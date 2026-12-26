# Disposable GitHub-hosted Windows runner only. Use pwsh with Start-Process -Environment.
param(
    [Parameter(Mandatory)][string]$Previous,
    [Parameter(Mandatory)][string]$Candidate
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows') {
    throw 'Installer tests require a GitHub-hosted Windows runner.'
}

$old = Get-Item -LiteralPath $Previous
$new = Get-Item -LiteralPath $Candidate
if ($old.Extension -ne '.msi' -or $new.Extension -ne '.msi' -or $old.FullName -eq $new.FullName) {
    throw 'Supply two distinct MSI files.'
}
$msi = Join-Path $env:SystemRoot 'System32\msiexec.exe'
$app = Join-Path $env:LOCALAPPDATA 'Programs\Cordette RC'
$exe = Join-Path $app 'Cordette.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs', 'DoNotVerify')) 'Cordette RC.lnk'

function Get-CordetteVersion {
    Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
        Where-Object DisplayName -EQ 'Cordette RC' | Select-Object -ExpandProperty DisplayVersion
}

function Invoke-CordetteCheck([string]$Program, [string]$Arguments, [int[]]$Expected = @(0)) {
    $child = Start-Process -FilePath $Program -ArgumentList $Arguments -Environment $testEnv -PassThru -WindowStyle Hidden
    try {
        if (-not $child.WaitForExit(120000)) {
            $child.Kill($true)
            throw "$(Split-Path -Leaf $Program) timed out."
        }
        if ($child.ExitCode -notin $Expected) {
            throw "$(Split-Path -Leaf $Program) returned $($child.ExitCode)."
        }
    } finally {
        $child.Dispose()
    }
}

function Assert-CordetteInstall([string]$Version, [string]$PackageVersion) {
    $installed = @(Get-CordetteVersion)
    if ($installed.Count -ne 1 -or $installed[0] -ne $Version) { throw "Expected only version $Version." }
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Missing launcher.' }
    if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { throw 'Missing Start menu shortcut.' }
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
    if ($link.TargetPath -ne $exe) { throw 'Unexpected shortcut target.' }
    $package = Get-Content -LiteralPath (Join-Path $app 'package.json') -Raw | ConvertFrom-Json
    if ($package.version -cne $PackageVersion) { throw "Expected application $PackageVersion." }
}

if ((Get-CordetteVersion) -or (Test-Path -LiteralPath $app) -or (Test-Path -LiteralPath $shortcut)) {
    throw 'Expected a clean runner.'
}
$temp = (Get-Item -LiteralPath $env:RUNNER_TEMP).FullName
$fixture = New-Item -ItemType Directory -Path (Join-Path $temp ('cordette-' + [guid]::NewGuid().ToString('N')))
$beforeRemoval = $null
$remove = $null
try {
    $testEnv = @{
        HOME = $fixture.FullName
        USERPROFILE = $fixture.FullName
        WEBVIEW2_USER_DATA_FOLDER = Join-Path $fixture.FullName 'WebView2'
        NODE_OPTIONS = $null
        CERUNE_BIN = $null
    }
    foreach ($key in [Environment]::GetEnvironmentVariables().Keys) {
        if ($key -like 'CORDETTE_*') { $testEnv[$key] = $null }
    }
    $profileDir = New-Item -ItemType Directory -Path (Join-Path $fixture.FullName '.cordette-rc')
    $database = Join-Path $profileDir.FullName 'reminders.sqlite'
    $node = Join-Path $app 'runtime\node.exe'
    $probe = Join-Path $fixture.FullName 'profile.mjs'
    # Persist fictional reminders using the installed runtime and its offline transport.
    @"
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = name => import(pathToFileURL(join(process.argv[2], 'lib', name + '.mjs')).href);
const { installed } = await load('edition');
const { dir } = installed();
assert.equal(dir, join(import.meta.dirname, '.cordette-rc'));
const { Runtime } = await load('runtime');
const { Demo, seed } = await load('demo');
const snapshot = join(import.meta.dirname, 'expected.json');
const runtime = new Runtime({
  filename: join(dir, 'reminders.sqlite'), storageKey: '01'.repeat(32),
  transport: new Demo(), credentials: key => key, now: () => Date.UTC(2035,0,1)
});
try {
  if (process.argv[3] === 'seed') {
    await seed(runtime);
    writeFileSync(snapshot, JSON.stringify(runtime.state().reminders), {flag:'wx'});
  }
  const reminders = runtime.state().reminders;
  assert.ok(reminders.length > 0);
  assert.deepEqual(reminders, JSON.parse(readFileSync(snapshot, 'utf8')));
} finally { runtime.close(); }
"@ | Set-Content -LiteralPath $probe -Encoding utf8

    Invoke-CordetteCheck $msi ('/i "{0}" /qn /norestart' -f $old.FullName)
    $remove = $old
    Assert-CordetteInstall '0.1.1' '0.1.0-rc.1'
    Invoke-CordetteCheck $node ('"{0}" "{1}" seed' -f $probe, $app)
    Invoke-CordetteCheck $msi ('/i "{0}" /qn /norestart' -f $new.FullName)
    $remove = $new
    Assert-CordetteInstall '0.1.2' '0.1.0-rc.2'
    Invoke-CordetteCheck $node ('"{0}" "{1}" verify' -f $probe, $app)
    Invoke-CordetteCheck $msi ('/i "{0}" /qn /norestart' -f $old.FullName) @(1603, 1638)
    Assert-CordetteInstall '0.1.2' '0.1.0-rc.2'
    Invoke-CordetteCheck $node ('"{0}" "{1}" verify' -f $probe, $app)
    $beforeRemoval = (Get-FileHash -LiteralPath $database).Hash

    foreach ($script in 'smoke.mjs', 'recovery.mjs') {
        Invoke-CordetteCheck $node ('"{0}" "{1}"' -f (Join-Path $PSScriptRoot $script), $app)
    }
    Invoke-CordetteCheck $exe '--self-test'
} finally {
    try {
        if ($remove) {
            if ((Get-CordetteVersion) -eq '0.1.1') { $remove = $old }
            Invoke-CordetteCheck $msi ('/x "{0}" /qn /norestart' -f $remove.FullName)
            if ((Get-CordetteVersion) -or (Test-Path -LiteralPath $shortcut)) {
                throw 'Uninstall left an application registration or shortcut.'
            }
            foreach ($file in 'Cordette.exe', 'server.mjs', 'runtime\node.exe', 'runtime\cerune.exe') {
                if (Test-Path -LiteralPath (Join-Path $app $file)) { throw "Uninstall left $file." }
            }
            if ($beforeRemoval -and (Get-FileHash -LiteralPath $database).Hash -ne $beforeRemoval) {
                throw 'User data changed during the demo or uninstall.'
            }
        }
    } finally {
        if ($fixture.Parent.FullName -eq $temp -and $fixture.Name -match '^cordette-[0-9a-f]{32}$') {
            Remove-Item -LiteralPath $fixture.FullName -Force -Recurse
        }
    }
}
Write-Output 'Cordette RC installation, upgrade, demo and removal passed.'
