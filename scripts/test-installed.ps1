# Disposable GitHub-hosted Windows runner only. Use pwsh with Start-Process -Environment.
param(
    [Parameter(Mandatory)][string]$Previous,
    [Parameter(Mandatory)][ValidateRange(1,99)][int]$PreviousRc,
    [Parameter(Mandatory)][string]$Candidate,
    [Parameter(Mandatory)][ValidateRange(1,99)][int]$CandidateRc
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or $env:GITHUB_ACTIONS -cne 'true' -or
    $env:RUNNER_ENVIRONMENT -cne 'github-hosted' -or $env:RUNNER_OS -cne 'Windows') {
    throw 'Installer tests require a GitHub-hosted Windows runner.'
}

if ($PreviousRc -ge $CandidateRc) { throw 'Expected a newer RC.' }
$old = Get-Item -LiteralPath $Previous
$new = Get-Item -LiteralPath $Candidate
if ($old.Extension -ne '.msi' -or $new.Extension -ne '.msi' -or $old.FullName -eq $new.FullName) {
    throw 'Supply two distinct MSI files.'
}
$msi = Join-Path $env:SystemRoot 'System32\msiexec.exe'
$app = Join-Path $env:LOCALAPPDATA 'Programs\Cordette RC'
$exe = Join-Path $app 'Cordette.exe'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs', 'DoNotVerify')) 'Cordette RC.lnk'

# Read these two product registrations through Windows Installer itself.
$installer = New-Object -ComObject WindowsInstaller.Installer
function Get-CordetteProductCode([string]$Path) {
    $db = $installer.OpenDatabase($Path, 0)
    $view = $db.OpenView("SELECT Value FROM Property WHERE Property = 'ProductCode'")
    [void]$view.Execute()
    $record = $view.Fetch()
    $code = $record.StringData(1)
    [void]$view.Close()
    if (!$code) { throw 'Missing MSI product code.' }
    return $code
}
$codes = @((Get-CordetteProductCode $old.FullName), (Get-CordetteProductCode $new.FullName))
if ($codes[0] -eq $codes[1]) { throw 'Expected different MSI product codes.' }

function Get-CordetteVersion {
    foreach ($code in $codes) {
        $state = $installer.ProductState($code)
        if ($state -eq -1) { continue }
        if ($state -ne 5) { throw "Unexpected MSI product state $state." }
        if ($installer.ProductInfo($code, 'ProductName') -cne 'Cordette RC') { throw 'Unexpected MSI name.' }
        $installer.ProductInfo($code, 'VersionString')
    }
}

function Invoke-CordetteCheck([string]$Program, [string]$Arguments, [int[]]$Expected = @(0)) {
    # Keep Windows Installer on the runner's real profile. Only the app,
    # demo and storage probes receive a temporary application home.
    $options = @{}
    if ($Program -ne $msi) { $options.Environment = $testEnv }
    $child = Start-Process -FilePath $Program -ArgumentList $Arguments @options -PassThru -WindowStyle Hidden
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
    if ($installed.Count -ne 1 -or $installed[0] -ne $Version) { throw "Expected only version $Version. Found $($installed.Count) products [$installed]." }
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
const { AppSettings } = await load('settings');
const prefs = new AppSettings({dir, folder: '.cordette-rc'});
const before = await prefs.manage({op:'settings'});
if (process.argv[3] === 'seed') {
  assert.equal(before.values.theme, 'lilac');
  await prefs.manage({op:'save-settings', revision:before.revision,
    values:{...before.values, theme:'sky', dailyBackup:true}});
}
const after = await prefs.manage({op:'settings'});
assert.equal(after.values.theme, 'sky');
assert.equal(after.values.dailyBackup, true);
assert.equal(after.values.restoreBots, false);
assert.equal(after.warning, null);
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

    Write-Host 'Install the previous release and seed fictional reminders'
    Invoke-CordetteCheck $msi ('/i "{0}" /qn /norestart' -f $old.FullName)
    $remove = $old
    Assert-CordetteInstall "0.1.$PreviousRc" "0.1.0-rc.$PreviousRc"
    Invoke-CordetteCheck $node ('"{0}" "{1}" seed' -f $probe, $app)
    Write-Host 'Upgrade and verify reminders and preferences'
    Invoke-CordetteCheck $msi ('/i "{0}" /qn /norestart' -f $new.FullName)
    $remove = $new
    Assert-CordetteInstall "0.1.$CandidateRc" "0.1.0-rc.$CandidateRc"
    Invoke-CordetteCheck $node ('"{0}" "{1}" verify' -f $probe, $app)
    Write-Host 'Reject a downgrade and verify the reminders again'
    Invoke-CordetteCheck $msi ('/i "{0}" /qn /norestart' -f $old.FullName) @(1603, 1638)
    Assert-CordetteInstall "0.1.$CandidateRc" "0.1.0-rc.$CandidateRc"
    Invoke-CordetteCheck $node ('"{0}" "{1}" verify' -f $probe, $app)
    $beforeRemoval = (Get-FileHash -LiteralPath $database).Hash

    Write-Host 'Restore window placement using the installed executable on an isolated desktop'
    $compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $windowProbe = Join-Path $fixture.FullName 'WindowProbe.exe'
    & $compiler /nologo /warnaserror+ /codepage:65001 /platform:x64 "/out:$windowProbe" `
        (Join-Path $PSScriptRoot 'WindowDisplayTest.cs') (Join-Path $PSScriptRoot 'InstalledWindowTest.cs')
    if ($LASTEXITCODE) { throw 'Failed to compile the window probe.' }
    Invoke-CordetteCheck $windowProbe ('"{0}"' -f $exe)

    Write-Host 'Check the installed RC credential helper with a disposable test entry'
    $vaultProbe = Join-Path $fixture.FullName 'vault-test.mjs'
    @'
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

const exe = join(process.argv[2], 'runtime', 'Cordette.Vault.exe');
// Bot aliases use B followed by digits. CI uses its own prefix and a random suffix.
const slot = 'token-CI_' + randomBytes(14).toString('hex').toUpperCase();
function check(condition) {
  if (!condition) throw new Error('Credential helper check failed');
}
function send(op, value, edition = 'rc') {
  const result = spawnSync(exe, [], {
    windowsHide: true, timeout: 10000, encoding: 'utf8',
    env: {SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR},
    input: JSON.stringify({op, edition, slot, value}) + '\n'
  });
  check(result.status === 0 && result.stderr === '');
  try { return JSON.parse(result.stdout); }
  catch { throw new Error('Invalid credential helper response'); }
}
function expectValue(value) {
  const result = send('get');
  check(result.ok === true && result.value === value);
}
function expectWrite(value) {
  const result = send('put', value);
  check(result.ok === true && !Object.hasOwn(result, 'value'));
  expectValue(value);
}

expectValue(null);
try {
  expectWrite('fixture-1');
  expectWrite('fixture-2-\u2605');
  const other = send('get', undefined, 'stable');
  check(other.ok === false && other.error === 'vault-unavailable');
  const oversized = send('put', 'x'.repeat(2561));
  check(oversized.ok === false && oversized.error === 'vault-unavailable');
  expectValue('fixture-2-\u2605');
} finally {
  check(send('delete').ok === true);
}
expectValue(null);
check(send('delete').ok === true);
'@ | Set-Content -LiteralPath $vaultProbe -Encoding utf8
    Invoke-CordetteCheck $node ('"{0}" "{1}"' -f $vaultProbe, $app)

    foreach ($script in 'smoke.mjs', 'recovery.mjs') {
        Write-Host "Run the installed runtime with $script"
        Invoke-CordetteCheck $node ('"{0}" "{1}"' -f (Join-Path $PSScriptRoot $script), $app)
    }
    # Some Windows Server images lack the WebView2 runtime bundled with Windows 11.
    if (!(Test-Path "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe") -and
        !(Test-Path "$env:LOCALAPPDATA\Microsoft\EdgeWebView\Application\*\msedgewebview2.exe")) {
        $bootstrap = Join-Path $fixture.FullName 'MicrosoftEdgeWebview2Setup.exe'
        Write-Host 'Download and verify the WebView2 bootstrapper'
        Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $bootstrap -ConnectionTimeoutSeconds 30 -OperationTimeoutSeconds 60
        $signature = Get-AuthenticodeSignature -LiteralPath $bootstrap
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,') {
            throw 'Unexpected WebView2 installer signature.'
        }
        Write-Host 'Install WebView2 on the hosted runner'
        # Wait for the bootstrapper, which may leave a background updater.
        $setup = Start-Process -FilePath $bootstrap -ArgumentList '/silent', '/install' -PassThru -WindowStyle Hidden
        try {
            if (-not $setup.WaitForExit(120000)) {
                $setup.Kill($true)
                throw 'WebView2 setup exceeded 120 seconds.'
            }
            if ($setup.ExitCode) { throw "WebView2 setup failed with code $($setup.ExitCode)." }
        } finally {
            $setup.Dispose()
        }
    }
    Write-Host 'Open Home, try the demo and return to Home in the installed app'
    Invoke-CordetteCheck $exe '--self-test'
} finally {
    try {
        if ($remove) {
            Write-Host 'Uninstall and check the saved data'
            if ((Get-CordetteVersion) -eq "0.1.$PreviousRc") { $remove = $old }
            Invoke-CordetteCheck $msi ('/x "{0}" /qn /norestart' -f $remove.FullName)
            if ((Get-CordetteVersion) -or (Test-Path -LiteralPath $shortcut)) {
                throw 'Uninstall left an application registration or shortcut.'
            }
            foreach ($file in 'Cordette.exe', 'server.mjs', 'runtime\node.exe', 'runtime\cerune.exe', 'runtime\Cordette.Vault.exe') {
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
