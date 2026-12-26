"""Try Cerune's standard constants on Cordette without changing the shipped sources."""
import argparse
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
import tomllib

ROOT = Path(__file__).resolve().parents[1]
ROUTES = {"hir", "mir", "ssa", "vm"}


def snapshot(directory):
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    files = ["Cerune.toml", "Cerune.lock", "Cerune.test.toml", "scripts/runtimes.json",
             "packages/discord/Cerune.toml", "packages/discord/src/*.ceru", "packages/discord/tests/*.ceru",
             "src/*.ceru", "tests/*.ceru", "examples/*.ceru"]
    data = subprocess.check_output(["git", "archive", "--format=tar", revision, "--", *files], cwd=ROOT)
    with tarfile.open(fileobj=io.BytesIO(data)) as archive:
        if any(not (member.isdir() or member.isfile()) for member in archive):
            raise SystemExit("Expected regular project files")
        archive.extractall(directory, filter="data")
    print("Cordette", revision, flush=True)


def check(label, compiler, directory, env):
    # project test compares each program's stdout and termination with Cerune.test.toml.
    proc = subprocess.run([compiler, "project", "test", "--manifest", "Cerune.toml",
                           "--tests", "Cerune.test.toml", "--allow-read", ".", "--json"],
                          cwd=directory, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, timeout=180)
    if not proc.stdout:
        raise SystemExit(f"{label} produced no test report")
    report = json.loads(proc.stdout)
    if report["schema"] != "cerune-project-test-result-v2":
        raise SystemExit(f"{label} needs per-route test results")
    tests = report["tests"]
    cases = tomllib.loads((directory / "Cerune.test.toml").read_text("utf-8"))["tests"]
    changed_targets = {"schedule-test", "next", "discord"}
    if set(tests) != set(cases) or not changed_targets <= {case["target"] for case in cases.values()}:
        raise SystemExit(f"{label} is missing required project tests")
    sources = {}
    for name, case in cases.items():
        test = tests[name]
        routes = [run["route"] for run in test["runs"]]
        if test["target"] != case["target"] or len(routes) != len(ROUTES) or set(routes) != ROUTES:
            raise SystemExit(f"{label}: incomplete target or routes for {name}")
        for run in test["runs"]:
            result = run["result"]
            route = run["route"]
            if result["status"] != "PASS" or not result["source_sha256"]:
                raise SystemExit(f"{label}: {name} on {route} returned {result['status']}")
            if test["target"] in changed_targets:
                sources[name, route] = result["source_sha256"]
    if proc.returncode:
        raise SystemExit(f"{label} exited with status {proc.returncode}")
    print(label, len(cases) * len(ROUTES), "route checks passed", flush=True)
    return sources


def use_constants(path, imports, replacements):
    source = path.read_text("utf-8")
    for original, replacement in replacements.items():
        if source.count(original) != 1:
            raise SystemExit(f"Review {path.name} before changing {original}")
        source = source.replace(original, replacement)
    path.write_text(imports + "\n" + source, "utf-8", newline="\n")


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("candidate", type=Path, help="Cerune executable with standard constants")
    args.add_argument("--release", type=Path, default=shutil.which("cerune"),
                      help="pinned Cerune executable (default: cerune on PATH)")
    options = args.parse_args()
    if not options.release or not options.release.is_file() or not options.candidate.is_file():
        args.error("Supply paths to both the released and candidate Cerune executables")
    release = options.release.resolve()
    candidate = options.candidate.resolve()

    with tempfile.TemporaryDirectory(prefix="cordette-units-") as tmp:
        project = Path(tmp) / "project"
        snapshot(project)
        env = {key: os.environ[key] for key in ("SystemRoot", "WINDIR") if key in os.environ}
        env.update(HOME=tmp, USERPROFILE=tmp, TEMP=tmp, TMP=tmp, TMPDIR=tmp, PATH="")
        pinned = json.loads((project / "scripts/runtimes.json").read_bytes())["cerune"]
        version = subprocess.check_output([release, "--version"], cwd=project, env=env,
                                          text=True, timeout=15).strip()
        if version != "cerune " + pinned:
            raise SystemExit(f"Use Cerune {pinned} for --release")

        check("Release, original", release, project, env)
        original = check("Candidate, original", candidate, project, env)
        # The schedule uses UTC or fixed-offset JST. Keep the 24-hour assumption here.
        use_constants(project / "src/schedule.ceru", 'import "std:time::units" as units;', {
            "const DAY: i64 = 1440;": "const DAY: i64 = units::MINUTES_PER_HOUR * 24;",
        })
        use_constants(project / "src/discord.ceru",
                      'import "std:num::limits" as bounds;\nimport "std:ascii" as ascii;', {
            "const MAX_COUNT: u64 = 9223372036854775807;": "const MAX_COUNT: u64 = u64(bounds::I64_MAX);",
            "byte == 32u8 || byte == 10u8": "byte == ascii::SPACE || byte == ascii::LF",
            "line[size - 1] != 10u8": "line[size - 1] != ascii::LF",
            "line[1] != 32u8": "line[1] != ascii::SPACE",
        })
        updated = check("Candidate, standard constants", candidate, project, env)
        for (name, route), before in original.items():
            if updated[name, route] == before:
                raise SystemExit(f"Unchanged inputs for {name} on {route}")


if __name__ == "__main__":
    main()
