"""Build Cordette.exe and its per-user MSI from the tested Windows payload."""
import json
import os
from pathlib import Path
import subprocess
import zipfile

from bundle import ROOT, download, write_files
from windows_msi import build_msi

SDK = ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4443.33/"
       "microsoft.web.webview2.1.0.4443.33.nupkg",
       "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b")
WIX = ("https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip",
       "6ac824e1642d6f7277d0ed7ea09411a508f6116ba6fae0aa5f2c7daa2ff43d31")


def package(files, work, dest, version):
    folder = work / "windows"
    write_files(folder, files)
    references = []
    with zipfile.ZipFile(download(*SDK)) as sdk:
        for part in ("Core", "WinForms"):
            name = f"Microsoft.Web.WebView2.{part}.dll"
            (folder / name).write_bytes(sdk.read("lib/net462/" + name))
            references.append("/reference:" + name)
        loader = "WebView2Loader.dll"
        (folder / loader).write_bytes(sdk.read("runtimes/win-x64/native/" + loader))
        for notice in ("LICENSE.txt", "NOTICE.txt"):
            (folder / "runtime" / ("WebView2-" + notice)).write_bytes(sdk.read(notice))

    csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([csc, "/nologo", "/utf8output", "/codepage:65001", "/platform:x64",
                    "/target:winexe", "/optimize+", "/out:Cordette.exe",
                    "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
                    *references, ROOT / "windows/Cordette.cs"], cwd=folder, check=True)

    wix = work / "wix"
    with zipfile.ZipFile(download(*WIX)) as tools:
        tools.extractall(wix)
    # The previous MSI is a synthetic fixture, never a release asset.
    previous = ROOT / "target/installer-tests" / dest.parent.name / "previous.msi"
    pkg = json.loads(files["package.json"])
    pkg["version"] = "0.1.0-rc.1"
    manifest = folder / "package.json"
    manifest.write_text(json.dumps(pkg), encoding="utf-8")
    build_msi(wix, folder, previous, pkg["version"])
    manifest.write_bytes(files["package.json"])
    build_msi(wix, folder, dest, version)
