"""Safe video/audio & caption URL importer powered by yt-dlp with SSRF guards and SSE progress."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import ipaddress
import threading
import time
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

from server.ffmpeg_util import find_ffmpeg_exe
from server.subtitles import detect_language, parse_subtitle, probe_media

# ===== SECURITY / SSRF VALIDATION =====
_ALLOWED_SCHEMES = {"http", "https"}
_BLOCKED_HOSTS = {"localhost", "localhost.localdomain", "0.0.0.0", "::1"}


def validate_public_media_url(url: str) -> str:
    """Validate URL scheme and reject literal private/loopback/local hosts (Fake-IP VPN friendly)."""
    raw = str(url or "").strip()
    if not raw:
        raise ValueError("لینک ویدیو یا صوت وارد نشده است.")
    parsed = urlparse(raw)
    if parsed.scheme.lower() not in _ALLOWED_SCHEMES or not parsed.netloc:
        raise ValueError("فقط لینک‌های معتبر http و https مجاز هستند.")

    host = (parsed.hostname or "").strip().lower()
    if not host or host in _BLOCKED_HOSTS or host.endswith((".local", ".internal", ".localhost")):
        raise ValueError("دسترسی به آدرس‌های شبکهٔ محلی مجاز نیست.")

    # Reject literal private/loopback/link-local IPs without breaking VPN TUN Fake-IP DNS resolution
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved:
            raise ValueError("دسترسی به IP محلی یا خصوصی مجاز نیست.")
    except ValueError as exc:
        if "مجاز نیست" in str(exc):
            raise

    return raw


def is_ytdlp_available() -> bool:
    try:
        import yt_dlp  # noqa: F401

        return True
    except Exception:
        return False


def _pick_downloaded_subtitle(sub_dir: Path, preferred_langs: tuple[str, ...] = ("en", "fa")) -> tuple[Path, str] | None:
    files = sorted(
        [p for p in sub_dir.iterdir() if p.is_file() and p.suffix.lower() in (".vtt", ".srt", ".ass")],
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    if not files:
        return None
    for lang in preferred_langs:
        for f in files:
            if f".{lang}." in f.name.lower() or f".{lang}-" in f.name.lower():
                return f, lang
    return files[0], ""


def download_url_into_session(
    url: str,
    session_dir: Path,
    quality: str = "720p",
    grab_subtitles: bool = True,
    preferred_lang: str = "en",
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Download video/audio (and optional existing captions) from a public URL using yt-dlp."""
    clean_url = validate_public_media_url(url)
    try:
        import yt_dlp
    except ImportError as exc:
        raise RuntimeError("بستهٔ yt-dlp در محیط مجازی نصب نیست.") from exc

    sdir = Path(session_dir).resolve()
    sdir.mkdir(parents=True, exist_ok=True)
    tmp_sub_dir = sdir / ".yt_subs"
    tmp_sub_dir.mkdir(exist_ok=True)
    for f in tmp_sub_dir.iterdir():
        if f.is_file():
            f.unlink(missing_ok=True)

    ffmpeg_exe = find_ffmpeg_exe()
    q = str(quality or "720p").lower()
    if q == "audio":
        fmt = "bestaudio[ext=m4a]/bestaudio/best"
        merge_fmt = None
    elif q == "1080p":
        fmt = "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
        merge_fmt = "mp4"
    else:
        fmt = "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]/best"
        merge_fmt = "mp4"

    last_emit_t = 0.0

    def _progress_hook(d: dict[str, Any]) -> None:
        nonlocal last_emit_t
        if cancel_event and cancel_event.is_set():
            raise RuntimeError("دانلود لینک ویدیو لغو شد.")
        st = d.get("status")
        now = time.monotonic()
        if st == "downloading":
            if now - last_emit_t < 0.25:
                return
            last_emit_t = now
            total = float(d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
            done = float(d.get("downloaded_bytes") or 0)
            pct = int(min(92, max(5, (done / total) * 90))) if total > 0 else 18
            eta = int(d["eta"]) if isinstance(d.get("eta"), (int, float)) else None
            if on_progress:
                on_progress({"stage": f"در حال دانلود از لینک ({pct}%)...", "progress": pct, "eta_s": eta})
        elif st == "finished":
            if on_progress:
                on_progress({"stage": "ادغام نهایی تصویر و صدا...", "progress": 94, "eta_s": None})

    out_tmpl = str(sdir / ".yt_media.%(ext)s")
    ydl_opts: dict[str, Any] = {
        "format": fmt,
        "outtmpl": {
            "default": out_tmpl,
            "subtitle": str(tmp_sub_dir / "cap.%(ext)s"),
        },
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "progress_hooks": [_progress_hook],
        "socket_timeout": 30,
    }
    if merge_fmt:
        ydl_opts["merge_output_format"] = merge_fmt
    if ffmpeg_exe:
        ydl_opts["ffmpeg_location"] = str(Path(ffmpeg_exe).parent)
        # Keep exact exe path when bundled filename isn't literally ffmpeg.exe
        if Path(ffmpeg_exe).name.lower() != "ffmpeg.exe":
            ydl_opts["ffmpeg_location"] = ffmpeg_exe

    if grab_subtitles:
        langs: list[str] = []
        for lc in (preferred_lang, "en", "en-US", "fa"):
            if lc and lc not in langs:
                langs.append(lc)
        ydl_opts["writesubtitles"] = True
        ydl_opts["writeautomaticsub"] = True
        ydl_opts["subtitleslangs"] = langs
        ydl_opts["subtitlesformat"] = "vtt/srt/best"

    if on_progress:
        on_progress({"stage": "در حال دریافت اطلاعات لینک با yt-dlp...", "progress": 4, "eta_s": None})

    # Clean stale .yt_media.* temp files before start
    for stale in sdir.glob(".yt_media.*"):
        stale.unlink(missing_ok=True)

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(clean_url, download=True)

    if cancel_event and cancel_event.is_set():
        raise RuntimeError("دانلود لینک ویدیو لغو شد.")

    title = str((info or {}).get("title") or "ویدیوی دانلودشده").strip()[:90]
    media_candidates = [
        p for p in sdir.glob(".yt_media.*")
        if p.is_file() and p.suffix.lower() not in (".part", ".ytdl", ".vtt", ".srt", ".ass")
    ]
    if not media_candidates:
        raise RuntimeError("فایل رسانه پس از دانلود یافت نشد.")
    media_candidates.sort(key=lambda p: p.stat().st_size, reverse=True)
    downloaded = media_candidates[0]
    ext = downloaded.suffix.lower() or (".m4a" if q == "audio" else ".mp4")
    stored_name = f"source{ext}"
    dst = sdir / stored_name

    # Remove old source.* files
    for old in sdir.glob("source.*"):
        if old.is_file() and old.name != stored_name:
            old.unlink(missing_ok=True)
    downloaded.replace(dst)
    for extra in sdir.glob(".yt_media.*"):
        extra.unlink(missing_ok=True)

    meta = probe_media(dst)
    cues: list[dict[str, Any]] = []
    detected_lang = preferred_lang
    sub_filename = ""

    if grab_subtitles:
        pref_order = tuple(dict.fromkeys([preferred_lang, "en", "fa"]))
        picked = _pick_downloaded_subtitle(tmp_sub_dir, pref_order)
        if picked is not None:
            sub_path, lang_hint = picked
            try:
                raw_sub = sub_path.read_text(encoding="utf-8", errors="replace")
                cues = parse_subtitle(raw_sub, sub_path.suffix)
                if cues:
                    sub_filename = sub_path.name
                    detected_lang = lang_hint or detect_language(
                        "\n".join(c["sourceText"] for c in cues[:25])
                    )
            except Exception:
                cues = []

    # Clean temporary subtitle folder
    for f in tmp_sub_dir.iterdir():
        if f.is_file():
            f.unlink(missing_ok=True)
    try:
        tmp_sub_dir.rmdir()
    except OSError:
        pass

    return {
        "title": title,
        "storedFile": stored_name,
        "filename": f"{title}{ext}",
        "sizeBytes": dst.stat().st_size,
        "meta": meta,
        "cues": cues,
        "detectedLang": detected_lang,
        "subtitleFilename": sub_filename,
    }
