"""Build and test a portable Cordette from committed files and pinned archives."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import tomllib
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
WIN = sys.platform == "win32"
SYSTEM = "windows" if WIN else "linux"
EXE = ".exe" if WIN else ""
NODE = "runtime/node" + EXE
CERUNE = "runtime/cerune" + EXE
APP = """
server.mjs check-bot.mjs backup.mjs adapters/discord/client.mjs
lib/cerune.mjs lib/demo.mjs lib/discord.mjs lib/edition.mjs lib/http.mjs
lib/private-fields.mjs lib/runtime.mjs lib/schedule.mjs
lib/vault.mjs lib/connections.mjs lib/recovery.mjs lib/backup-key.mjs
lib/settings.mjs lib/settings-host.mjs
public/index.html public/style.css public/app.js
src/discord.ceru src/main.ceru src/schedule.ceru src/desktop.ceru
""".split()
LIB = ["packages/discord/" + name for name in (
    "Cerune.toml", "src/permissions.ceru", "src/messages.ceru",
    "tests/messages.ceru", "tests/permissions.ceru")]
COMMANDS = {"Cordette": "server.mjs --home", "Demo": "server.mjs --demo",
            "Check": "check-bot.mjs", "Live": "server.mjs --live", "Backup": "backup.mjs"}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def download(url, digest):
    cache = ROOT / "target/deps" / url.rsplit("/", 1)[1]
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(url, timeout=90) as r:
            data = r.read(100_000_001)
        require(sha(data) == digest, "Unexpected download: " + cache.name)
        cache.write_bytes(data)
    data = cache.read_bytes()
    require(sha(data) == digest, "Unexpected cached file: " + cache.name)
    return io.BytesIO(data)


def tar_member(archive, name):
    item = archive.getmember(name)
    require(item.isfile(), "Expected a regular file: " + name)
    return archive.extractfile(item).read()


def runtimes(pins):
    expected = pins[SYSTEM]
    version = pins["node"]
    name = f"node-v{version}-" + ("win-x64" if WIN else "linux-x64")
    url = f"https://nodejs.org/dist/v{version}/{name}" + (".zip" if WIN else ".tar.xz")
    data = download(url, expected["node"])
    if WIN:
        with zipfile.ZipFile(data) as src:
            node, licence = src.read(name + "/node.exe"), src.read(name + "/LICENSE")
    else:
        with tarfile.open(fileobj=data) as src:
            node, licence = (tar_member(src, name + f) for f in ("/bin/node", "/LICENSE"))
    result = {NODE: node, "runtime/LICENSE-node": licence}
    version = pins["cerune"]
    kit = f"cerune-kit-{version}-{expected['triple']}.tar.gz"
    url = f"https://github.com/Cerune-Lang/Cerune/releases/download/v{version}/{kit}"
    with tarfile.open(fileobj=download(url, expected["cerune"])) as src:
        record = json.loads(tar_member(src, "cerune-kit/cerune-kit.json"))
        require(record["version"] == version and record["target"] == expected["triple"],
                "Wrong Cerune kit")
        record["files"] = {k: v for k, v in record["files"].items() if "/" not in k}
        entries = {"cerune" + EXE, "LICENSE-MIT", "LICENSE-APACHE", "LICENSE-FFI", "README.md"}
        require(record["schema"] == "cerune-kit-v1" and set(record["files"]) == entries,
                "Check the compiler files and licence notices")
        result["runtime/cerune-kit.json"] = (json.dumps(record, indent=2) + "\n").encode()
        for entry in sorted(entries):
            content = tar_member(src, "cerune-kit/" + entry)
            require(sha(content) == record["files"][entry], "Wrong Cerune file")
            result["runtime/" + entry] = content
    return result


def launchers():
    for command, args in COMMANDS.items():
        if WIN:
            lines = ["@echo off", "setlocal", 'set "NODE_OPTIONS="', 'set "NODE_PATH="',
                     'cd /d "%~dp0" || exit /b 1', f'".\\runtime\\node.exe" {args}',
                     "if errorlevel 1 (pause & exit /b 1)"]
            if command in ("Check", "Backup"):
                lines.append("pause")
            yield command + ".cmd", ("\r\n".join(lines) + "\r\n").encode()
        else:
            yield command + ".sh", (
                '#!/bin/sh\nset -eu\nunset NODE_OPTIONS NODE_PATH\n'
                'cd -P -- "$(dirname -- "$0")"\nexec ./runtime/node ' + args + '\n'
            ).encode()


def write_files(root, files):
    for name, data in files.items():
        dest = root / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        if name in (NODE, CERUNE) or name.endswith(".sh"):
            dest.chmod(0o755)


def build(source, revision, stage, env):
    pkg = json.loads(source["package.json"])
    version = pkg["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+(-rc\.\d+)?", version), "Bad release version")
    pins = json.loads(source["scripts/runtimes.json"])
    pkg.pop("scripts")
    pkg.update(revision=revision, node=pins["node"], cerune=pins["cerune"])
    files = {name: source[name] for name in APP}
    files["package.json"] = (json.dumps(pkg, indent=2) + "\n").encode()
    files["README.txt"] = source["docs/start.txt"]
    files.update(launchers())
    files.update(runtimes(pins))
    write_files(stage, files)
    if WIN:
        from windows_dist import build_vault
        files["runtime/Cordette.Vault.exe"] = build_vault(stage, version, source["windows/Vault.cs"])
    compiler = stage / CERUNE
    lib = stage.parent / "library"
    write_files(lib, {name.removeprefix("packages/discord/"): source[name] for name in LIB})
    common = ["--manifest", "Cerune.toml", "--allow-read", "."]
    packed = stage / "discord.cerupkg"
    subprocess.run([compiler, "project", "pack", *common, "-o", packed],
                   check=True, cwd=lib, env=env, stdout=subprocess.DEVNULL)
    files[packed.name] = packed.read_bytes()
    files["Cerune.toml"] = source["scripts/app.toml"].replace(
        b"@digest@", sha(files[packed.name]).encode())
    (stage / "Cerune.toml").write_bytes(files["Cerune.toml"])
    subprocess.run([compiler, "project", "lock", *common, "-o", "Cerune.lock"],
                   check=True, cwd=stage, env=env, stdout=subprocess.DEVNULL)
    files["Cerune.lock"] = (stage / "Cerune.lock").read_bytes()
    return f"Cordette-v{version}-{SYSTEM}-x64", files


def round_trip(out, folder, files, unpack):
    # Archive members come exclusively from the reviewed list, never a directory walk.
    if WIN:
        with zipfile.ZipFile(out, "x", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data in files.items():
                archive.writestr(zipfile.ZipInfo(folder + "/" + name), data,
                                 compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(out) as archive:
            archive.extractall(unpack)
    else:
        with out.open("xb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", filename="", mtime=0) as stream, \
                tarfile.open(fileobj=stream, mode="w") as archive:
            for name, data in files.items():
                info = tarfile.TarInfo(folder + "/" + name)
                info.mode = 0o755 if name in (NODE, CERUNE) or name.endswith(".sh") else 0o644
                info.size = len(data)
                archive.addfile(info, io.BytesIO(data))
        with tarfile.open(out) as archive:
            archive.extractall(unpack, filter="data")
    app = unpack / folder
    actual = {str(p.relative_to(app).as_posix()): sha(p.read_bytes())
              for p in unpack.rglob("*") if p.is_file()}
    require(actual == {name: sha(data) for name, data in files.items()}, "Archive mismatch")
    for name, data in files.items():
        if not name.startswith("runtime/"):
            require(not re.search(rb"-----BEGIN [^\n]*PRIVATE KEY|(?:CORDETTE_\w+\s*=\s*\S)|"
                                  rb"[\w-]{23,28}\.[\w-]{6}\.[\w-]{27,}|SQLite format 3\x00", data),
                    "Check for private data in " + name)
    return app


def check_routes(app, env):
    """Replay public cases with the installed compiler and the actual packed library."""
    suite = tomllib.loads((ROOT / "Cerune.test.toml").read_text("utf-8"))["tests"]
    consumer = app.parent / "consumer"
    package = consumer / "discord.cerupkg"
    digest = sha((app / package.name).read_bytes())
    manifest = f"""schema = 1
[project]
name = "consumer"
[sources]
roots = ["src"]
[dependencies.discord]
path = "discord.cerupkg"
package = "discord"
version = "0.1.0"
sha256 = "{digest}"
[targets.sample]
kind = "application"
entry = "src/main.ceru"
"""
    write_files(consumer, {"Cerune.toml": manifest.encode(),
                           "src/main.ceru": (ROOT / "examples/consumer.ceru").read_bytes()})
    shutil.copyfile(app / package.name, package)

    def run(directory, target, case, route):
        return subprocess.run(
            [app / CERUNE, "project", "run", target, "--manifest", "Cerune.toml",
             "--allow-read", ".", "--route", route, "--", *case.get("args", [])],
            cwd=directory, env=env, input=case.get("stdin", "").encode(),
            capture_output=True, timeout=30)

    tested = set()
    total = 0
    for name, case in suite.items():
        target = case["target"]
        if target == "schedule-test":  # Development-only test entry.
            continue
        directory = consumer if target == "sample" else app
        require(set(case["routes"]) == {"hir", "mir", "ssa", "vm"}, f"Missing route for {name}")
        for route in case["routes"]:
            result = run(directory, target, case, route)
            require(case["expect"]["termination"] == "normal" and result.returncode == 0
                    and result.stdout == case["expect"]["stdout"].encode() and not result.stderr,
                    f"Bundled {name} failed on {route}")
            total += 1
        tested.add(target)
    require(tested >= {"next", "discord", "sample", "desktop"}, "Missing application test")
    # Change only the consumer's disposable copy. A digest error must precede any output.
    with package.open("ab") as f:
        f.write(b"\n")
    rejected = run(consumer, "sample", {}, "vm")
    require(rejected.returncode == 1 and not rejected.stdout
            and b"source package SHA-256 mismatch: discord.cerupkg" in rejected.stderr,
            "Expected a package digest mismatch before execution")
    print(total, "portable route checks passed and modified package rejected")


def main():
    require(sys.platform in ("win32", "linux") and platform.machine().lower() in ("x86_64", "amd64"),
            "Build on Windows or Linux x64")
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    subprocess.run(["git", "diff", "--quiet", "HEAD", "--", "."], cwd=ROOT, check=True)
    names = [*APP, *LIB, "package.json", "scripts/runtimes.json", "scripts/app.toml", "docs/start.txt"]
    if WIN:
        names.append("windows/Vault.cs")
    snapshot = subprocess.check_output(["git", "archive", "--format=tar", revision, "--", *names], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(snapshot)) as src:
        source = {name: tar_member(src, name) for name in names}
    with tempfile.TemporaryDirectory(prefix="Cordette build ") as temp:
        work = Path(temp)
        home = work / "empty home"
        home.mkdir()
        env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ}
        env.update(HOME=str(home), USERPROFILE=str(home), TEMP=temp, TMP=temp, TMPDIR=temp, PATH="")
        folder, files = build(source, revision, work / "staging", env)
        archive = work / (folder + (".zip" if WIN else ".tar.gz"))
        app = round_trip(archive, folder, files, work / "extracted")
        pkg = json.loads(files["package.json"])
        for exe, version in [(NODE, "v" + pkg["node"]), (CERUNE, "cerune " + pkg["cerune"])]:
            got = subprocess.check_output([app / exe, "--version"], cwd=app, text=True, env=env)
            require(got.strip() == version, "Runtime version mismatch")
        subprocess.run([app / CERUNE, "project", "lock", "--manifest", "Cerune.toml",
                        "--allow-read", ".", "--check"], cwd=app, env=env, check=True)
        subprocess.run([app / CERUNE, "doctor"], cwd=app, check=True, env=env, stdout=subprocess.DEVNULL)
        check_routes(app, env)
        # Exercise the user launcher with an empty environment and no possible recipient.
        # The health check must ask for setup before any Discord requests.
        check = ([str(Path(env["SystemRoot"]) / "System32/cmd.exe"), "/d", "/c", "Check.cmd"]
                 if WIN else ["./Check.sh"])
        started = subprocess.run(check, env={**env, "PATH": os.defpath}, cwd=app,
                                 stdin=subprocess.DEVNULL, capture_output=True, timeout=30)
        require(started.returncode == 1 and started.stdout.startswith(b"setup "),
                "Check launcher did not stop at setup")
        for test in ["smoke", "recovery"]:
            subprocess.run([app / NODE, ROOT / f"scripts/{test}.mjs", app], cwd=work,
                           env=env, check=True, timeout=90)
        dest = ROOT / "target/dist" / revision / archive.name
        dest.parent.mkdir(parents=True, exist_ok=True)
        require(not dest.exists(), "Use a fresh output directory")
        shutil.copyfile(archive, dest)
        print(revision, sha(dest.read_bytes()), dest.name, len(files), "files")
        if "--installer" in sys.argv:
            version = pkg["version"]
            require("-rc." in version, "Review the installer profile before a stable release")
            if WIN:
                import windows_dist
                installer = dest.with_suffix(".msi")
                windows_dist.package(files, work, installer, version)
            else:
                import deb
                installer = dest.parent / (folder + ".deb")
                require(not installer.exists(), "Use a fresh output directory")
                shutil.copyfile(deb.package(files, folder, version, work), installer)
            print(revision, sha(installer.read_bytes()), installer.name)


if __name__ == "__main__":
    main()
