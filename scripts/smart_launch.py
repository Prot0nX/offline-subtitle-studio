"""Smart cross-platform bootstrapper & launcher for Offline Subtitle Studio.

Uses Python standard library only so it can run BEFORE .venv exists:
1. Creates .venv (preferring `uv`, falling back to built-in `venv` + `pip`) and caches pyproject.toml hash.
2. Detects missing native Rust CLIs (tinytranslate-cli, tinyasr-cli) and builds them automatically if cargo is present.
3. Checks offline AI models (TinyTranslate en/fa + TinyASR fa/en-fa + TinyLID) and downloads any missing files automatically.
4. Finds an available local port (starting at 7875) and launches the web studio.
"""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import argparse
import hashlib
import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

# ===== CONFIGURATION =====
ROOT_DIR = Path(__file__).resolve().parent.parent
VENV_DIR = ROOT_DIR / ".venv"
NATIVE_DIR = ROOT_DIR / "native"
IS_WINDOWS = os.name == "nt"
EXE_SUFFIX = ".exe" if IS_WINDOWS else ""
DEFAULT_PORT = int(os.environ.get("SUBTITLE_STUDIO_PORT", "7875"))


# ===== HELPERS =====
def _configure_stdio_utf8() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                pass


def _utf8_env() -> dict[str, str]:
    env = dict(os.environ)
    env.setdefault("PYTHONUTF8", "1")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    return env


def _step(msg: str) -> None:
    print(f"\n==> {msg}", flush=True)


def _ok(msg: str) -> None:
    print(f"  [OK] {msg}", flush=True)


def _warn(msg: str) -> None:
    print(f"  [WARN] {msg}", flush=True)


def _venv_python() -> Path:
    return VENV_DIR / ("Scripts/python.exe" if IS_WINDOWS else "bin/python")


def _pyproject_hash() -> str:
    data = (ROOT_DIR / "pyproject.toml").read_bytes()
    return hashlib.sha256(data).hexdigest()[:16]


def _run(cmd: list[str], cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=str(cwd or ROOT_DIR), check=check, text=True, env=_utf8_env())


def _find_free_port(preferred: int, span: int = 20) -> int:
    for port in range(preferred, preferred + span):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    return preferred


# ===== BOOTSTRAP STEPS =====
def ensure_python_version() -> None:
    if sys.version_info < (3, 12):
        raise SystemExit(
            f"[ERROR] Python 3.12+ is required (detected {sys.version_info.major}.{sys.version_info.minor})."
        )


def ensure_venv_and_deps(install_dev: bool = False) -> Path:
    _step("1/4 Checking Python virtual environment & dependencies (.venv)")
    vpy = _venv_python()
    stamp_file = VENV_DIR / ".deps.sha256"
    target_stamp = _pyproject_hash() + ("+dev" if install_dev else "")

    uv_exe = shutil.which("uv")
    if not vpy.is_file():
        if uv_exe:
            _ok("Creating virtual environment with uv...")
            _run([uv_exe, "venv", str(VENV_DIR)])
        else:
            _ok("Creating virtual environment with python -m venv...")
            _run([sys.executable, "-m", "venv", str(VENV_DIR)])

    if stamp_file.is_file() and stamp_file.read_text(encoding="utf-8").strip() == target_stamp:
        _ok("Virtual environment and all packages are up to date.")
        return vpy

    pkg_spec = ".[dev]" if install_dev else "."
    if uv_exe:
        _ok(f"Installing dependencies with uv ({pkg_spec})...")
        _run([uv_exe, "pip", "install", "--python", str(vpy), "-e", pkg_spec])
    else:
        _ok(f"Installing dependencies with pip ({pkg_spec})...")
        _run([str(vpy), "-m", "pip", "install", "--upgrade", "pip"])
        _run([str(vpy), "-m", "pip", "install", "-e", pkg_spec])

    stamp_file.write_text(target_stamp, encoding="utf-8")
    _ok("Python package installation complete.")
    return vpy


def _binary_is_stale(bin_path: Path, cli_dir: Path) -> bool:
    if not bin_path.is_file():
        return True
    src_main = cli_dir / "src" / "main.rs"
    cargo_toml = cli_dir / "Cargo.toml"
    bin_mtime = bin_path.stat().st_mtime
    for src in (src_main, cargo_toml):
        if src.is_file() and src.stat().st_mtime > bin_mtime:
            return True
    return False


def ensure_native_binaries(force_rebuild: bool = False) -> None:
    _step("2/4 Checking native Rust binaries (TinyTranslate + TinyASR)")
    tr_cli_dir = NATIVE_DIR / "tinytranslate-cli"
    asr_cli_dir = NATIVE_DIR / "tinyasr-cli"
    tr_bin = tr_cli_dir / "target" / "release" / f"tinytranslate-cli{EXE_SUFFIX}"
    asr_bin = asr_cli_dir / "target" / "release" / f"tinyasr-cli{EXE_SUFFIX}"

    need_tr = force_rebuild or _binary_is_stale(tr_bin, tr_cli_dir)
    need_asr = force_rebuild or _binary_is_stale(asr_bin, asr_cli_dir)
    if not need_tr and not need_asr:
        _ok("Both native binaries (tinytranslate-cli and tinyasr-cli) are ready.")
        return

    cargo = shutil.which("cargo")
    git_exe = shutil.which("git")
    if not cargo or not git_exe:
        _warn("Cargo (Rust) or Git was not found for automatic native builds.")
        _warn("Install Rust from https://rustup.rs/ and re-run to enable offline translation and ASR.")
        return

    tr_src = NATIVE_DIR / "tinytranslate-src"
    if not (tr_src / "Cargo.toml").is_file():
        _ok("Cloning TinyTranslate source from GitHub...")
        _run(
            [
                git_exe,
                "clone",
                "--depth",
                "1",
                "--filter=blob:none",
                "--sparse",
                "https://github.com/dkaraush/tinytranslate.git",
                str(tr_src),
            ]
        )
        _run([git_exe, "sparse-checkout", "set", "src"], cwd=tr_src)

    asr_src = NATIVE_DIR / "tinyasr-src"
    if not (asr_src / "Cargo.toml").is_file():
        _ok("Cloning TinyASR source from GitHub...")
        _run([git_exe, "clone", "--depth", "1", "https://github.com/dkaraush/tinyasr.git", str(asr_src)])

    if not (tr_cli_dir / "Cargo.toml").is_file() or not (asr_cli_dir / "Cargo.toml").is_file():
        _warn("Rust crate files were not found in native/tinytranslate-cli or native/tinyasr-cli.")
        _warn("Run `git restore native/tinytranslate-cli native/tinyasr-cli` to restore them.")
        return

    if need_tr:
        _ok("Building tinytranslate-cli (release)...")
        _run([cargo, "build", "--release"], cwd=tr_cli_dir)

    if need_asr:
        _ok("Building tinyasr-cli (release)...")
        _run([cargo, "build", "--release"], cwd=asr_cli_dir)

    _ok("Native Rust binaries built successfully.")


def ensure_offline_models(vpy: Path, skip_models: bool = False) -> None:
    _step("3/4 Checking offline AI models (TinyTranslate en<->fa, TinyASR fa/en-fa, TinyLID)")
    if skip_models:
        _warn("Skipped model check/download via --skip-models (models can be installed in the web panel).")
        return

    check_code = """
import sys
from pathlib import Path
from server.tinytranslate_bridge import get_translate_status, download_translate_models
from server.tinyasr_bridge import get_asr_status, download_models

for stream in (sys.stdout, sys.stderr):
    if hasattr(stream, "reconfigure"):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

root = Path.cwd()
tr = get_translate_status(root)
asr = get_asr_status(root)

if tr["models_ready"]:
    print("  [OK] TinyTranslate models (en <-> fa) are ready.", flush=True)
else:
    print("  [DL] Downloading offline TinyTranslate models (en, fa)...", flush=True)
    last_pct = [-1]
    def _tr_prog(u):
        p = int(u.get("progress", 0))
        if p != last_pct[0]:
            last_pct[0] = p
            print(f"       TinyTranslate download: {p}%", flush=True)
    download_translate_models(root, langs=["en", "fa"], on_progress=_tr_prog)

if asr["models_ready"] and asr.get("lid_ready"):
    print("  [OK] TinyASR models (fa, en-fa) and TinyLID speech language detector are ready.", flush=True)
else:
    print("  [DL] Downloading offline TinyASR (fa, en-fa) and TinyLID models...", flush=True)
    last_pct_asr = [-1]
    def _asr_prog(u):
        p = int(u.get("progress", 0))
        if p != last_pct_asr[0]:
            last_pct_asr[0] = p
            print(f"       TinyASR download: {p}%", flush=True)
    download_models(root, models=["lid", "fa", "en-fa"], on_progress=_asr_prog)
"""
    proc = _run([str(vpy), "-c", check_code], check=False)
    if proc.returncode != 0:
        _warn("Automatic model download failed (likely offline). You can still start the app and install models later from the top bar.")


def launch_server(vpy: Path, port: int, no_browser: bool) -> None:
    _step("4/4 Launching Offline Subtitle Studio local server")
    chosen_port = _find_free_port(port)
    if chosen_port != port:
        _warn(f"Port {port} is busy; automatically selected free port {chosen_port}.")

    args = [str(vpy), "-u", "-m", "server.app", f"--port={chosen_port}"]
    if no_browser:
        args.append("--no-browser")
    _ok(f"Web Studio URL: http://127.0.0.1:{chosen_port}")
    try:
        subprocess.run(args, cwd=str(ROOT_DIR), check=False, env=_utf8_env())
    except KeyboardInterrupt:
        print("\nExiting Offline Subtitle Studio.", flush=True)


# ===== ENTRYPOINT =====
def main() -> None:
    _configure_stdio_utf8()
    ensure_python_version()
    parser = argparse.ArgumentParser(description="Smart automated launcher for Offline Subtitle Studio")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"Preferred HTTP port (default: {DEFAULT_PORT})")
    parser.add_argument("--no-browser", action="store_true", help="Do not open browser automatically")
    parser.add_argument("--skip-models", action="store_true", help="Skip automatic offline model check/download")
    parser.add_argument("--rebuild-native", action="store_true", help="Force rebuild of Rust native CLIs")
    parser.add_argument("--dev", action="store_true", help="Also install dev dependencies (pytest)")
    parser.add_argument("--check", action="store_true", help="Verify environment & setup without starting the server")
    args = parser.parse_args()

    vpy = ensure_venv_and_deps(install_dev=args.dev)
    ensure_native_binaries(force_rebuild=args.rebuild_native)
    ensure_offline_models(vpy, skip_models=args.skip_models)

    if args.check:
        _ok("Environment check passed. Run without --check to start the studio.")
        return

    launch_server(vpy, port=args.port, no_browser=args.no_browser)


if __name__ == "__main__":
    main()
