"""Package the tested Cordette RC files and verify a rootless extraction."""
import os
import subprocess

from bundle import NODE, CERUNE, ROOT, require, write_files

APP = "opt/cordette-rc"
COMMAND = "usr/bin/cordette-rc"
DESKTOP = "usr/share/applications/cordette-rc.desktop"

# Resolve the executable so the same launcher works in the extracted test tree.
LAUNCHER = b"""#!/bin/sh
set -eu
usage() { echo 'Usage: cordette-rc [demo|check|live|backup]' >&2; exit 2; }
[ "$#" -le 1 ] || usage
if [ "$#" -eq 0 ]; then
  script=Cordette
else
  case "$1" in
    demo)   script=Demo ;;
    check)  script=Check ;;
    live)   script=Live ;;
    backup) script=Backup ;;
    *)      usage ;;
  esac
fi
self=$(/usr/bin/readlink -f -- "$0")
exec "${self%/*}/../../opt/cordette-rc/$script.sh"
"""
MENU = b"""[Desktop Entry]
Type=Application
Name=Cordette RC
Comment=Open Cordette to set up a bot or try the demo
Exec=/usr/bin/cordette-rc
Terminal=true
Categories=Network;
"""


def mode(name):
    executable = name in (COMMAND, f"{APP}/{NODE}", f"{APP}/{CERUNE}")
    return 0o755 if executable or name.endswith(".sh") else 0o644


def package(files, folder, version, work):
    os.umask(0o022)
    control = f"""Package: cordette-rc
Version: {version.replace('-rc.', '~rc.')}
Architecture: amd64
Section: net
Priority: optional
Maintainer: Cerune-Lang
Homepage: https://github.com/Cerune-Lang/Cordette
Depends: libc6 (>= 2.34), libgcc-s1, libstdc++6, libsecret-tools, zenity, gnome-keyring | org.freedesktop.secrets
Description: Cordette release candidate for managing Discord reminders
 Includes the offline demo and bundled Cerune and Node.js runtimes.
"""
    root = work / "package"
    write_files(root / APP, files)
    additions = {COMMAND: LAUNCHER, DESKTOP: MENU, "DEBIAN/control": control.encode()}
    write_files(root, additions)
    (root / COMMAND).chmod(0o755)
    deb = work / (folder + ".deb")
    unpack = work / "unpacked"
    env = dict(HOME=str(work), TMPDIR=str(work), PATH=os.defpath, LC_ALL="C")
    subprocess.run(["dpkg-deb", "--root-owner-group", "--build", root, deb], env=env, check=True)
    subprocess.run(["dpkg-deb", "--raw-extract", deb, unpack], env=env, check=True)

    expected = {f"{APP}/{name}": data for name, data in files.items()}
    expected.update(additions)
    for path in unpack.rglob("*"):
        require(not path.is_symlink(), "Unexpected link in package")
        if path.is_dir():
            continue
        name = path.relative_to(unpack).as_posix()
        require(path.is_file() and name in expected and path.read_bytes() == expected.pop(name),
                "Package content mismatch")
        require(path.stat().st_mode & 0o7777 == mode(name), "Package permission mismatch")
    require(not expected, "Missing package files")
    command = unpack / COMMAND
    for args, status, prefix in [(["check"], 1, b"setup "), (["other"], 2, b"Usage:"),
                                 (["demo", "live"], 2, b"Usage:")]:
        result = subprocess.run([command, *args], env=env, cwd=work, capture_output=True,
                                stdin=subprocess.DEVNULL, timeout=30)
        require(result.returncode == status and (result.stdout + result.stderr).startswith(prefix),
                "Unexpected Cordette launcher result")
    app = unpack / APP
    subprocess.run([app / NODE, ROOT / "scripts/smoke.mjs", app], cwd=work,
                   env={**env, "PATH": ""}, check=True, timeout=90)
    return deb
