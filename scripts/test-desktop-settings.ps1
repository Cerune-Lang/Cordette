$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$settings = Join-Path $PSScriptRoot '..\windows\DesktopSettings.cs'
$test = Join-Path $PSScriptRoot 'DesktopSettingsTest.cs'
$display = Join-Path $PSScriptRoot '..\windows\WindowDisplay.cs'
$displayTest = Join-Path $PSScriptRoot 'WindowDisplayTest.cs'
$exercise = @'
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { windowsHost } from './lib/settings-host.mjs';

const child = spawn(process.argv[2], [], {stdio:['pipe','pipe','inherit']});
const done = once(child,'exit');
const host = windowsHost(createInterface({input:child.stdout}),child.stdin);
const flags = {tray:true,hidden:true,closeToTray:false,notifications:true};
try {
  await host.apply(flags);
  assert.equal(await host.login(),false);
  await host.apply(flags,true);
  await host.apply(flags,true);
  await host.apply({...flags,hidden:false});
  assert.equal(await host.login(),true);
  await host.apply(flags,false);
  assert.equal(await host.login(),false);
} finally {
  child.stdin.end();
}
assert.deepEqual(await done,[0,null]);
'@

Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    foreach ($edition in 'CORDETTE_RC','CORDETTE_STABLE') {
        $exe = Join-Path ([IO.Path]::GetTempPath()) ("Cordette.Settings.$([guid]::NewGuid()).exe")
        try {
            & $compiler /nologo /warnaserror+ /codepage:65001 /platform:x64 "/define:$edition" "/out:$exe" $settings $test $display $displayTest
            if ($LASTEXITCODE -ne 0) { throw "Failed to compile $edition settings test." }
            $exercise | node --input-type=module - $exe
            if ($LASTEXITCODE -ne 0) { throw "Failed to verify $edition settings." }
            Write-Output "Verified $edition desktop settings."
        } finally {
            if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
        }
    }
} finally {
    Pop-Location
}
