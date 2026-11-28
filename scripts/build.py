#!/usr/bin/env python3
"""Cross-build the standalone Windows x64 GUI with pinned Zig 0.13.0."""
import hashlib
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
ZIG = [sys.executable, "-m", "ziglang"]


def run(*args):
    subprocess.run([*ZIG, *args], cwd=ROOT, check=True)


def main():
    version = subprocess.check_output([*ZIG, "version"], text=True).strip()
    if version != "0.13.0":
        raise SystemExit("Install the pinned toolchain: pip install ziglang==0.13.0")
    (ROOT / ".cache").mkdir(exist_ok=True)
    (ROOT / "release").mkdir(exist_ok=True)
    run("rc", "/fo", ".cache/app.res", "/I", "resources", "resources/app.rc")
    run(
        "cc", "-target", "x86_64-windows-gnu", "-O2", "-s",
        "-Wall", "-Wextra", "-Werror", "-Wno-unused-command-line-argument",
        "-municode", "-Wl,--subsystem,windows",
        "src/winmain.c", "src/catalog.c", ".cache/app.res",
        "-lcomctl32", "-lwinhttp", "-lws2_32", "-lshell32", "-ladvapi32",
        "-lbcrypt", "-lgdi32", "-lrasapi32", "-o", "release/LocalVPN-SSTP.exe",
    )
    binary = ROOT / "release/LocalVPN-SSTP.exe"
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    (ROOT / "release/SHA256SUMS.txt").write_text(
        f"{digest}  LocalVPN-SSTP.exe\n", encoding="ascii"
    )
    print(f"Built {binary.name}: {binary.stat().st_size:,} bytes\nSHA256: {digest}")


if __name__ == "__main__":
    main()
