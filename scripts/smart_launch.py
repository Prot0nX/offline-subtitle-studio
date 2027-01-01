"""Smart cross-platform bootstrapper & launcher for Offline Subtitle Studio.

Uses Python standard library only so it can run BEFORE .venv exists:
1. Creates .venv (preferring `uv`, falling back to built-in `venv` + `pip`) and caches pyproject.toml hash.
2. Detects missing native Rust CLIs (tinytranslate-cli, tinyasr-cli) and builds them automatically if cargo is present.
3. Checks offline AI models (TinyTranslate en/fa + TinyASR fa/en-fa) and downloads any missing files automatically.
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

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from console_rtl import configure_stdio_utf8, print_console, utf8_subprocess_env

# ===== CONFIGURATION =====
ROOT_DIR = SCRIPTS_DIR.parent
VENV_DIR = ROOT_DIR / ".venv"
NATIVE_DIR = ROOT_DIR / "native"
IS_WINDOWS = os.name == "nt"
EXE_SUFFIX = ".exe" if IS_WINDOWS else ""
DEFAULT_PORT = int(os.environ.get("SUBTITLE_STUDIO_PORT", "7875"))


# ===== HELPERS =====
def _step(msg: str) -> None:
    print("", flush=True)
    print_console(msg, prefix="==> ", flush=True)


def _ok(msg: str) -> None:
    print_console(msg, prefix="  [OK] ", flush=True)


def _warn(msg: str) -> None:
    print_console(msg, prefix="  [WARN] ", flush=True)


def _venv_python() -> Path:
    return VENV_DIR / ("Scripts/python.exe" if IS_WINDOWS else "bin/python")


def _pyproject_hash() -> str:
    data = (ROOT_DIR / "pyproject.toml").read_bytes()
    return hashlib.sha256(data).hexdigest()[:16]


def _run(cmd: list[str], cwd: Path | None = None, check: bool = True) -> subprocess.CompletedProcess[str]:
    return subprocess.run(cmd, cwd=str(cwd or ROOT_DIR), check=check, text=True, env=utf8_subprocess_env())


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
    _step("1/4 بررسی محیط مجازی پایتون و وابستگی‌ها (.venv)")
    vpy = _venv_python()
    stamp_file = VENV_DIR / ".deps.sha256"
    target_stamp = _pyproject_hash() + ("+dev" if install_dev else "")

    uv_exe = shutil.which("uv")
    if not vpy.is_file():
        if uv_exe:
            _ok("استفاده از uv برای ساخت سریع محیط مجازی...")
            _run([uv_exe, "venv", str(VENV_DIR)])
        else:
            _ok("استفاده از ماژول venv پایتون برای ساخت محیط مجازی...")
            _run([sys.executable, "-m", "venv", str(VENV_DIR)])

    if stamp_file.is_file() and stamp_file.read_text(encoding="utf-8").strip() == target_stamp:
        _ok("محیط مجازی و تمام بسته‌ها به‌روز هستند.")
        return vpy

    pkg_spec = ".[dev]" if install_dev else "."
    if uv_exe:
        _ok(f"نصب وابستگی‌ها با uv ({pkg_spec})...")
        _run([uv_exe, "pip", "install", "--python", str(vpy), "-e", pkg_spec])
    else:
        _ok(f"نصب وابستگی‌ها با pip ({pkg_spec})...")
        _run([str(vpy), "-m", "pip", "install", "--upgrade", "pip"])
        _run([str(vpy), "-m", "pip", "install", "-e", pkg_spec])

    stamp_file.write_text(target_stamp, encoding="utf-8")
    _ok("نصب بسته‌های پایتون تکمیل شد.")
    return vpy


def ensure_native_binaries(force_rebuild: bool = False) -> None:
    _step("2/4 بررسی باینری‌های بومی Rust (TinyTranslate + TinyASR)")
    tr_bin = NATIVE_DIR / "tinytranslate-cli" / "target" / "release" / f"tinytranslate-cli{EXE_SUFFIX}"
    asr_bin = NATIVE_DIR / "tinyasr-cli" / "target" / "release" / f"tinyasr-cli{EXE_SUFFIX}"

    if not force_rebuild and tr_bin.is_file() and asr_bin.is_file():
        _ok("هر دو باینری بومی tinytranslate-cli و tinyasr-cli آماده هستند.")
        return

    cargo = shutil.which("cargo")
    git_exe = shutil.which("git")
    if not cargo or not git_exe:
        _warn("ابزار Cargo (Rust) یا Git برای کامپایل خودکار باینری‌ها یافت نشد.")
        _warn("برای فعال‌سازی ترجمه و ASR آفلاین، Rust را از https://rustup.rs/ نصب کرده و مجدداً اجرا کنید.")
        return

    tr_src = NATIVE_DIR / "tinytranslate-src"
    if not (tr_src / "Cargo.toml").is_file():
        _ok("دریافت سورس سبک TinyTranslate از GitHub...")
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
        _ok("دریافت سورس TinyASR از GitHub...")
        _run([git_exe, "clone", "--depth", "1", "https://github.com/dkaraush/tinyasr.git", str(asr_src)])

    tr_cli_dir = NATIVE_DIR / "tinytranslate-cli"
    asr_cli_dir = NATIVE_DIR / "tinyasr-cli"
    if not (tr_cli_dir / "Cargo.toml").is_file() or not (asr_cli_dir / "Cargo.toml").is_file():
        _warn("فایل‌های پروژه Rust در native/tinytranslate-cli یا native/tinyasr-cli یافت نشدند.")
        _warn("برای بازیابی آن‌ها دستور git restore native/tinytranslate-cli native/tinyasr-cli را اجرا کنید.")
        return

    if force_rebuild or not tr_bin.is_file():
        _ok("کامپایل tinytranslate-cli در حالت Release...")
        _run([cargo, "build", "--release"], cwd=tr_cli_dir)

    if force_rebuild or not asr_bin.is_file():
        _ok("کامپایل tinyasr-cli در حالت Release...")
        _run([cargo, "build", "--release"], cwd=asr_cli_dir)

    _ok("باینری‌های بومی Rust با موفقیت ساخته شدند.")


def ensure_offline_models(vpy: Path, skip_models: bool = False) -> None:
    _step("3/4 بررسی مدل‌های آفلاین (TinyTranslate en⇄fa و TinyASR fa/en-fa)")
    if skip_models:
        _warn("بررسی و دانلود خودکار مدل‌ها با پرچم --skip-models رد شد (در پنل وب نیز قابل دانلود هستند).")
        return

    check_code = """
import sys
from pathlib import Path

root = Path.cwd()
scripts_dir = root / "scripts"
if str(scripts_dir) not in sys.path:
    sys.path.insert(0, str(scripts_dir))

from console_rtl import configure_stdio_utf8, print_console
from server.tinytranslate_bridge import get_translate_status, download_translate_models
from server.tinyasr_bridge import get_asr_status, download_models

configure_stdio_utf8()
tr = get_translate_status(root)
asr = get_asr_status(root)

if tr["models_ready"]:
    print_console("مدل‌های TinyTranslate (en ⇄ fa) آماده هستند.", prefix="  [OK] ", flush=True)
else:
    print_console("دانلود خودکار مدل‌های آفلاین TinyTranslate (en و fa)...", prefix="  [DL] ", flush=True)
    download_translate_models(
        root,
        langs=["en", "fa"],
        on_progress=lambda u: print_console(
            str(u.get("stage", "")),
            prefix=f"       TinyTranslate: {u.get('progress', 0)}% - ",
            flush=True,
        ),
    )

if asr["models_ready"] and asr.get("lid_ready"):
    print_console("مدل‌های TinyASR (fa، en-fa) و تشخیص زبان صوت (TinyLID) آماده هستند.", prefix="  [OK] ", flush=True)
else:
    print_console("دانلود خودکار مدل‌های آفلاین TinyASR و TinyLID (تشخیص زبان صوت)...", prefix="  [DL] ", flush=True)
    download_models(
        root,
        models=["lid", "fa", "en-fa"],
        on_progress=lambda u: print_console(
            str(u.get("stage", "")),
            prefix=f"       TinyASR: {u.get('progress', 0)}% - ",
            flush=True,
        ),
    )
"""
    proc = _run([str(vpy), "-c", check_code], check=False)
    if proc.returncode != 0:
        _warn("دانلود خودکار مدل‌ها با خطا مواجه شد (احتمالاً نبود اینترنت). برنامه همچنان قابل اجراست و مدل‌ها را بعداً از نوار بالای پنل می‌توانید نصب کنید.")


def launch_server(vpy: Path, port: int, no_browser: bool) -> None:
    _step("4/4 راه‌اندازی سرور محلی Offline Subtitle Studio")
    chosen_port = _find_free_port(port)
    if chosen_port != port:
        _warn(f"پورت {port} در حال استفاده بود؛ به‌طور خودکار پورت آزاد {chosen_port} انتخاب شد.")

    args = [str(vpy), "-u", "-m", "server.app", f"--port={chosen_port}"]
    if no_browser:
        args.append("--no-browser")
    _ok(f"آدرس پنل وب: http://127.0.0.1:{chosen_port}")
    try:
        subprocess.run(args, cwd=str(ROOT_DIR), check=False, env=utf8_subprocess_env())
    except KeyboardInterrupt:
        print("", flush=True)
        print_console("خروج از برنامه.", flush=True)


# ===== ENTRYPOINT =====
def main() -> None:
    configure_stdio_utf8()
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
        _ok("بررسی خودکار محیط با موفقیت کامل شد. برای اجرا بدون --check فراخوانی کنید.")
        return

    launch_server(vpy, port=args.port, no_browser=args.no_browser)


if __name__ == "__main__":
    main()
