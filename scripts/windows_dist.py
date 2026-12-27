"""Build Cordette.exe and its per-user MSI from the tested Windows payload."""
import os
from pathlib import Path
import re
import subprocess
import zipfile

from bundle import ROOT, download, write_files
from windows_msi import build_msi

SDK = ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4443.33/"
       "microsoft.web.webview2.1.0.4443.33.nupkg",
       "a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b")
WIX = ("https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip",
       "6ac824e1642d6f7277d0ed7ea09411a508f6116ba6fae0aa5f2c7daa2ff43d31")
PREVIOUS_MSI = ("https://github.com/Cerune-Lang/Cordette/releases/download/v0.1.0-rc.7/"
                "Cordette-v0.1.0-rc.7-windows-x64.msi",
                "bd7230f4a041089f743273c398fc7eed6cf0f86fe8d36f965f7b0f2a8e57ea11")


def _edition(version):
    if not re.fullmatch(r"\d+\.\d+\.\d+(?:-rc\.\d+)?", version):
        raise ValueError("Expected a release or RC version for the Windows build")
    return "CORDETTE_RC" if "-rc." in version else "CORDETTE_STABLE"


def build_vault(stage, version, source):
    """Bind the credential namespace to the edition before archiving the Windows payload."""
    edition = _edition(version)
    script = stage / "Vault.cs"
    script.write_bytes(source)
    output = stage / "runtime/Cordette.Vault.exe"
    csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    subprocess.run([csc, "/nologo", "/utf8output", "/codepage:65001", "/platform:x64",
                    "/target:winexe", "/optimize+", "/define:" + edition, "/out:" + str(output),
                    "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
                    "/reference:System.Web.Extensions.dll", script], cwd=stage, check=True)
    return output.read_bytes()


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
                    "/target:winexe", "/optimize+", "/define:" + _edition(version), "/out:Cordette.exe",
                    "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll",
                    *references, ROOT / "windows/DesktopSettings.cs", ROOT / "windows/WindowDisplay.cs",
                    ROOT / "windows/Cordette.cs"],
                   cwd=folder, check=True)

    wix = work / "wix"
    with zipfile.ZipFile(download(*WIX)) as tools:
        tools.extractall(wix)
    # Test the upgrade from the published installer. Only the candidate goes into dist.
    previous = ROOT / "target/installer-tests" / dest.parent.name / "previous.msi"
    previous.parent.mkdir(parents=True, exist_ok=True)
    with download(*PREVIOUS_MSI) as msi, previous.open("xb") as output:
        output.write(msi.getbuffer())
    build_msi(wix, folder, dest, version)
