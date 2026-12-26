"""Build a per-user, x64 MSI from the reviewed Cordette staging directory."""
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from uuid import UUID, uuid5
from xml.etree.ElementTree import Element, ElementTree, SubElement as add

# Keep both families stable across upgrades. A preview can coexist with a release.
RC = UUID("87f346c6-b332-4468-9466-72b06e355667")
STABLE = UUID("d2973bfc-c26a-4da8-b14d-bd7831fc3dc8")


def _edition(version):
    match = re.fullmatch(r"([0-9]+)\.([0-9]+)\.([0-9]+)(?:-rc\.([1-9][0-9]?))?", version)
    if not match:
        raise ValueError("Expected major.minor.patch or major.minor.patch-rc.1 to -rc.99")
    major, minor, patch = map(int, match.groups()[:3])
    rc = match[4]
    # Windows Installer compares just three numbers. Reserve two digits in
    # the preview family's third field so that rc.10 follows rc.9.
    build = patch * 100 + int(rc) if rc else patch
    if major > 255 or minor > 255 or build > 65535:
        raise ValueError("Version exceeds Windows Installer limits")
    name, family = ("Cordette RC", RC) if rc else ("Cordette", STABLE)
    return name, family, f"{major}.{minor}.{build}"


def _dialogs(product):
    # Stock WiX dialogs, fixed install location and no placeholder license.
    add(product, "UIRef", Id="WixUI_Common")
    add(product, "Property", Id="ARPNOMODIFY", Value="1")
    ui = add(product, "UI")
    for style, size, bold in [("Normal", "8", "no"), ("Bigger", "12", "no"), ("Title", "9", "yes")]:
        add(ui, "TextStyle", Id="WixUI_Font_" + style, FaceName="Tahoma", Size=size, Bold=bold)
    add(ui, "Property", Id="DefaultUIFont", Value="WixUI_Font_Normal")
    add(ui, "Property", Id="WixUI_Mode", Value="Minimal")
    for dialog in ("ErrorDlg", "FatalError", "FilesInUse", "MsiRMFilesInUse", "PrepareDlg",
                   "ProgressDlg", "ResumeDlg", "UserExit", "WelcomeDlg", "VerifyReadyDlg",
                   "MaintenanceWelcomeDlg", "MaintenanceTypeDlg", "ExitDialog"):
        add(ui, "DialogRef", Id=dialog)
    for start, button, end, condition in [
        ("WelcomeDlg", "Next", "VerifyReadyDlg", "1"),
        ("VerifyReadyDlg", "Back", "WelcomeDlg", "NOT Installed OR PATCH"),
        ("VerifyReadyDlg", "Back", "MaintenanceTypeDlg", "Installed AND NOT PATCH"),
        ("MaintenanceWelcomeDlg", "Next", "MaintenanceTypeDlg", "1"),
        ("MaintenanceTypeDlg", "Back", "MaintenanceWelcomeDlg", "1"),
        ("MaintenanceTypeDlg", "RepairButton", "VerifyReadyDlg", "1"),
        ("MaintenanceTypeDlg", "RemoveButton", "VerifyReadyDlg", "1"),
    ]:
        add(ui, "Publish", Dialog=start, Control=button, Event="NewDialog", Value=end).text = condition
    add(ui, "Publish", Dialog="ExitDialog", Control="Finish", Event="EndDialog",
        Value="Return", Order="999").text = "1"


def _payload(product, folder, name, family):
    root = add(product, "Directory", Id="TARGETDIR", Name="SourceDir")
    add(root, "Directory", Id="ProgramMenuFolder")
    local = add(root, "Directory", Id="LocalAppDataFolder")
    programs = add(local, "Directory", Id="LocalPrograms", Name="Programs")
    dirs = {folder: add(programs, "Directory", Id="INSTALLFOLDER", Name=name)}
    feature = add(product, "Feature", Id="Complete", Title=name, Level="1")
    launcher = None
    for path in sorted(folder.rglob("*")):
        if path.is_symlink() or path.is_junction() or re.search(r"\.(db|sqlite3?)($|[-.])", path.name, re.I):
            raise ValueError("Unexpected link or database in the MSI staging folder")
        relative = path.relative_to(folder).as_posix()
        guid = uuid5(family, "path/" + relative.casefold())
        parent = dirs[path.parent]
        if path.is_dir():
            dirs[path] = add(parent, "Directory", Id="D" + guid.hex, Name=path.name)
            continue
        if not path.is_file():
            raise ValueError("Expected a regular file in the MSI staging folder")

        # Per-user components use HKCU key paths. Keep the component identity
        # tied to its installed path even when the staged files change order.
        component = add(parent, "Component", Id="C" + guid.hex, Guid=str(guid), Win64="yes")
        add(feature, "ComponentRef", Id=component.get("Id"))
        add(component, "RegistryValue", Root="HKCU", Key=rf"Software\Cerune-Lang\{name}\Files",
            Name=guid.hex, Type="integer", Value="1", KeyPath="yes")
        file_id = "F" + guid.hex
        add(component, "File", Id=file_id, Source=str(path), Name=path.name)
        if relative == "Cordette.exe":
            launcher = component
            add(component, "Shortcut", Id="StartMenu", Directory="ProgramMenuFolder", Name=name,
                Target=f"[#{file_id}]", WorkingDirectory="INSTALLFOLDER", Advertise="no")
    if launcher is None:
        raise ValueError("Missing Cordette.exe")
    # RemoveFolder applies only to empty directories. Never use a wildcard
    # RemoveFile, even during a major upgrade.
    for directory in [*reversed(dirs.values()), programs]:
        key = directory.get("Id")
        add(launcher, "RemoveFolder", Id="Remove" + key, Directory=key, On="uninstall")


def build_msi(wix: Path, folder: Path, output: Path, version: str) -> None:
    name, family, number = _edition(version)
    if output.exists() or output.is_symlink():
        raise FileExistsError(output)
    wix = wix.resolve(strict=True)
    package = Element("Wix", xmlns="http://schemas.microsoft.com/wix/2006/wi")
    product = add(package, "Product", Id=str(uuid5(family, "product/" + number)),
                  Manufacturer="Cerune-Lang", Name=name, Language="1033",
                  Version=number, UpgradeCode=str(family))
    add(product, "Package", InstallerVersion="500", InstallScope="perUser", Compressed="yes",
        Description=f"{name} v{version}")
    add(product, "Condition", Message="Install for the current user only.").text = "NOT ALLUSERS"
    add(product, "MajorUpgrade", Schedule="afterInstallInitialize",
        DowngradeErrorMessage=f"A newer version of {name} is already installed.")
    add(product, "MediaTemplate", EmbedCab="yes")
    _payload(product, folder.resolve(strict=True), name, family)
    _dialogs(product)

    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output.parent) as directory:
        work = Path(directory)
        ElementTree(package).write(work / "app.wxs", encoding="utf-8", xml_declaration=True)
        subprocess.run([wix / "candle.exe", "-nologo", "-arch", "x64", "app.wxs"],
                       cwd=work, check=True)
        # ICE91 covers shared machine installs. The launch condition enforces per-user.
        subprocess.run([wix / "light.exe", "-nologo", "-sice:ICE91", "-ext", wix / "WixUIExtension.dll",
                        "-cultures:en-us", "-spdb", "-out", "app.msi", "app.wixobj"],
                       cwd=work, check=True)
        # Windows rename fails if another build has claimed this name.
        (work / "app.msi").rename(output)
