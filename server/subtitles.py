"""Subtitle parsing (SRT/VTT/ASS), word-to-cue grouping, multi-format export, and FFmpeg Hardsub/Softsub."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import json
import re
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable

from server.ffmpeg_util import find_ffmpeg_exe, find_ffprobe_exe, probe_media_info, require_ffmpeg_exe
from server.languages import detect_text_language, is_rtl_lang

# ===== CONFIGURATION =====
SUPPORTED_SUBTITLE_EXTS = {".srt", ".vtt", ".ass", ".ssa"}
SUPPORTED_VIDEO_EXTS = {".mp4", ".mkv", ".mov", ".webm", ".avi", ".m4v"}
SUPPORTED_AUDIO_EXTS = {".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac", ".opus", ".wma"}
SUPPORTED_MEDIA_EXTS = SUPPORTED_VIDEO_EXTS | SUPPORTED_AUDIO_EXTS

_PERSIAN_RE = re.compile(r"[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]")
_LATIN_RE = re.compile(r"[A-Za-z]")
_SRT_TIME_RE = re.compile(
    r"(?:(?P<h>\d{1,2}):)?(?P<m>\d{2}):(?P<s>\d{2})[.,](?P<ms>\d{1,3})"
)
_ASS_TIME_RE = re.compile(r"(?P<h>\d+):(?P<m>\d{2}):(?P<s>\d{2})[.,](?P<cs>\d{1,2})")
_ASS_OVERRIDE_RE = re.compile(r"\{[^}]*\}")
_SENTENCE_END_RE = re.compile(r"[.!?؟؛]+$")
_HTML_TAG_STRIP_RE = re.compile(r"<[^>]+>")


# ===== LANGUAGE DETECTION =====
def detect_language(text: str) -> str:
    """Detect the dominant language code of subtitle or plain text offline."""
    return detect_text_language(text)


def is_rtl_text(text: str) -> bool:
    return is_rtl_lang(detect_language(text))


# ===== TIME FORMATTING / PARSING =====
def parse_timestamp(ts: str) -> float:
    m = _SRT_TIME_RE.search(ts.strip())
    if not m:
        raise ValueError(f"Invalid subtitle timestamp: {ts!r}")
    h = int(m.group("h") or 0)
    mi = int(m.group("m"))
    s = int(m.group("s"))
    ms_raw = m.group("ms")
    ms = int(ms_raw.ljust(3, "0")[:3])
    return round(h * 3600 + mi * 60 + s + ms / 1000.0, 3)


def _parse_ass_timestamp(ts: str) -> float:
    m = _ASS_TIME_RE.search(ts.strip())
    if not m:
        raise ValueError(f"Invalid ASS timestamp: {ts!r}")
    h = int(m.group("h"))
    mi = int(m.group("m"))
    s = int(m.group("s"))
    cs = int(m.group("cs").ljust(2, "0")[:2])
    return round(h * 3600 + mi * 60 + s + cs / 100.0, 3)


def format_srt_time(sec: float) -> str:
    clamped = max(0.0, float(sec))
    total_ms = int(round(clamped * 1000))
    total_s, ms = divmod(total_ms, 1000)
    h, rem = divmod(total_s, 3600)
    m, s = divmod(rem, 60)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def format_vtt_time(sec: float) -> str:
    return format_srt_time(sec).replace(",", ".")


def format_ass_time(sec: float) -> str:
    clamped = max(0.0, float(sec))
    total_cs = int(round(clamped * 100))
    total_s, cs = divmod(total_cs, 100)
    h, rem = divmod(total_s, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


# ===== SUBTITLE PARSERS =====
def _make_cue(idx: int, start: float, end: float, text: str) -> dict[str, Any]:
    s = max(0.0, round(float(start), 3))
    e = max(s + 0.05, round(float(end), 3))
    return {
        "id": f"cue_{idx:04d}",
        "index": idx,
        "start": s,
        "end": e,
        "sourceText": text.strip(),
        "translatedText": "",
    }


def parse_srt(raw: str) -> list[dict[str, Any]]:
    text = raw.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    blocks = re.split(r"\n{2,}", text.strip())
    cues: list[dict[str, Any]] = []
    for blk in blocks:
        lines = [ln for ln in blk.split("\n") if ln.strip() != ""]
        if not lines:
            continue
        arrow_idx = -1
        for i, ln in enumerate(lines):
            if "-->" in ln:
                arrow_idx = i
                break
        if arrow_idx < 0:
            continue
        parts = lines[arrow_idx].split("-->", 1)
        try:
            start = parse_timestamp(parts[0])
            end = parse_timestamp(parts[1])
        except ValueError:
            continue
        body = "\n".join(lines[arrow_idx + 1 :]).strip()
        if not body:
            continue
        cues.append(_make_cue(len(cues) + 1, start, end, body))
    return cues


def parse_vtt(raw: str) -> list[dict[str, Any]]:
    text = raw.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    blocks = re.split(r"\n{2,}", text.strip())
    cues: list[dict[str, Any]] = []
    for blk in blocks:
        head = blk.strip().upper()
        if head.startswith("WEBVTT") or head.startswith("NOTE") or head.startswith("STYLE") or head.startswith("REGION"):
            continue
        lines = [ln for ln in blk.split("\n") if ln.strip() != ""]
        arrow_idx = -1
        for i, ln in enumerate(lines):
            if "-->" in ln:
                arrow_idx = i
                break
        if arrow_idx < 0:
            continue
        parts = lines[arrow_idx].split("-->", 1)
        try:
            start = parse_timestamp(parts[0])
            end_part = parts[1].strip().split()[0]
            end = parse_timestamp(end_part)
        except (ValueError, IndexError):
            continue
        body = "\n".join(lines[arrow_idx + 1 :]).strip()
        if not body:
            continue
        cues.append(_make_cue(len(cues) + 1, start, end, body))
    return cues


def parse_ass(raw: str) -> list[dict[str, Any]]:
    text = raw.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    in_events = False
    field_map: dict[str, int] = {"Start": 1, "End": 2, "Text": 9}
    max_split = 9
    cues: list[dict[str, Any]] = []

    for line in text.split("\n"):
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("["):
            in_events = stripped.lower() == "[events]"
            continue
        if not in_events:
            continue
        if stripped.lower().startswith("format:"):
            cols = [c.strip() for c in stripped.split(":", 1)[1].split(",")]
            field_map = {name: i for i, name in enumerate(cols)}
            max_split = max(0, len(cols) - 1)
            continue
        if not stripped.lower().startswith("dialogue:"):
            continue
        payload = stripped.split(":", 1)[1].lstrip()
        parts = payload.split(",", max_split)
        s_idx = field_map.get("Start", 1)
        e_idx = field_map.get("End", 2)
        t_idx = field_map.get("Text", max_split)
        if len(parts) <= max(s_idx, e_idx, t_idx):
            continue
        try:
            start = _parse_ass_timestamp(parts[s_idx])
            end = _parse_ass_timestamp(parts[e_idx])
        except ValueError:
            continue
        body = parts[t_idx]
        body = body.replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
        body = _ASS_OVERRIDE_RE.sub("", body).strip()
        if not body:
            continue
        cues.append(_make_cue(len(cues) + 1, start, end, body))
    return cues


def parse_subtitle(raw: str, filename_or_ext: str = ".srt") -> list[dict[str, Any]]:
    """Parse SRT, VTT, or ASS/SSA subtitle text into normalized cues."""
    ext = Path(filename_or_ext).suffix.lower() if "." in filename_or_ext else f".{filename_or_ext.lower().lstrip('.')}"
    if ext == ".vtt" or raw.lstrip("\ufeff").lstrip().upper().startswith("WEBVTT"):
        return parse_vtt(raw)
    if ext in (".ass", ".ssa") or "[events]" in raw.lower():
        return parse_ass(raw)
    return parse_srt(raw)


# ===== ASR WORDS -> SUBTITLE CUES =====
def words_to_cues(
    words: list[dict[str, Any]],
    max_chars: int = 48,
    max_duration_s: float = 5.5,
    pause_gap_s: float = 0.65,
) -> list[dict[str, Any]]:
    """Group TinyASR word timestamps into natural, broadcast-readable subtitle cues."""
    cleaned: list[dict[str, Any]] = []
    for w in words or []:
        txt = str(w.get("text", "")).strip()
        if not txt:
            continue
        s = float(w.get("start", 0.0))
        e = max(s + 0.05, float(w.get("end", s + 0.15)))
        cleaned.append({"text": txt, "start": s, "end": e})

    if not cleaned:
        return []

    cues: list[dict[str, Any]] = []
    buf: list[dict[str, Any]] = []
    buf_chars = 0

    def _flush() -> None:
        nonlocal buf, buf_chars
        if not buf:
            return
        txt = " ".join(item["text"] for item in buf).strip()
        txt = re.sub(r"\s+([.,!?;:،؛؟])", r"\1", txt)
        cues.append(_make_cue(len(cues) + 1, buf[0]["start"], buf[-1]["end"], txt))
        buf = []
        buf_chars = 0

    for w in cleaned:
        if buf:
            gap = w["start"] - buf[-1]["end"]
            dur = w["end"] - buf[0]["start"]
            next_len = buf_chars + 1 + len(w["text"])
            if gap >= pause_gap_s or dur > max_duration_s or next_len > max_chars:
                _flush()
        buf.append(w)
        buf_chars = (buf_chars + 1 + len(w["text"])) if buf_chars else len(w["text"])
        if _SENTENCE_END_RE.search(w["text"]) and (len(buf) >= 3 or buf_chars >= 18):
            _flush()
    _flush()

    # Guarantee strictly non-overlapping timestamps
    for i in range(len(cues) - 1):
        if cues[i]["end"] > cues[i + 1]["start"]:
            cues[i]["end"] = round(max(cues[i]["start"] + 0.05, cues[i + 1]["start"] - 0.01), 3)
    return cues


# ===== MULTI-FORMAT EXPORTERS =====
def _cue_text_for_mode(cue: dict[str, Any], mode: str) -> str:
    src = str(cue.get("sourceText") or "").strip()
    tgt = str(cue.get("translatedText") or "").strip()
    if mode == "source":
        return src
    if mode == "bilingual":
        if tgt and src:
            return f"{tgt}\n{src}"
        return tgt or src
    return tgt or src


def format_srt(cues: list[dict[str, Any]], mode: str = "translated") -> str:
    out: list[str] = []
    idx = 0
    for cue in cues or []:
        txt = _cue_text_for_mode(cue, mode)
        if not txt:
            continue
        idx += 1
        out.append(f"{idx}\n{format_srt_time(cue['start'])} --> {format_srt_time(cue['end'])}\n{txt}\n")
    return "\n".join(out)


def format_vtt(cues: list[dict[str, Any]], mode: str = "translated") -> str:
    out: list[str] = ["WEBVTT\n"]
    for cue in cues or []:
        txt = _cue_text_for_mode(cue, mode)
        if not txt:
            continue
        out.append(f"{format_vtt_time(cue['start'])} --> {format_vtt_time(cue['end'])}\n{txt}\n")
    return "\n".join(out)


def format_plain_text(cues: list[dict[str, Any]], mode: str = "translated") -> str:
    parts: list[str] = []
    for cue in cues or []:
        txt = _cue_text_for_mode(cue, mode)
        if txt:
            parts.append(txt.replace("\n", " "))
    return "\n".join(parts)


def _escape_ass_text(text: str) -> str:
    cleaned = _HTML_TAG_STRIP_RE.sub("", text)
    cleaned = cleaned.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
    return cleaned.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\\N")


def _hex_to_ass_color(hex_color: str | None, alpha_0_to_1: float = 1.0, fallback: str = "&H00FFFFFF") -> str:
    """Convert CSS #RRGGBB + opacity (1.0=opaque, 0.0=transparent) to ASS &HAABBGGRR."""
    raw = str(hex_color or "").strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(c * 2 for c in raw)
    if len(raw) != 6 or not re.fullmatch(r"[0-9A-Fa-f]{6}", raw):
        return fallback
    r, g, b = raw[0:2].upper(), raw[2:4].upper(), raw[4:6].upper()
    # ASS alpha byte: 00 = opaque, FF = transparent
    op = max(0.0, min(1.0, float(alpha_0_to_1)))
    aa = f"{int(round((1.0 - op) * 255)):02X}"
    return f"&H{aa}{b}{g}{r}"


def format_ass_for_hardsub(
    cues: list[dict[str, Any]],
    track: str = "translated",
    target_lang: str = "fa",
    style_cfg: dict[str, Any] | None = None,
    play_res: tuple[int, int] = (1920, 1080),
) -> str:
    """Build a crisp ASS subtitle script using VazirmatnFD with Persian RTL shaping and Style Studio customization."""
    cfg = style_cfg or {}
    w = max(320, int(play_res[0] or 1920))
    h = max(320, int(play_res[1] or 1080))
    base_dim = min(w, h)

    size_key = str(cfg.get("fontSize") or "medium").lower()
    if cfg.get("fontSizePx") is not None:
        px_1080 = max(20.0, min(110.0, float(cfg["fontSizePx"])))
        font_size = max(20, int(round(px_1080 * (base_dim / 1080.0))))
    else:
        size_ratio = {"small": 0.040, "medium": 0.052, "large": 0.066}.get(size_key, 0.052)
        font_size = max(22, int(round(base_dim * size_ratio)))
    secondary_size = max(18, int(round(font_size * 0.78)))

    weight_key = str(cfg.get("fontWeight") or "bold").lower()
    bold_flag = 0 if weight_key == "regular" else -1

    pos_key = str(cfg.get("position") or "bottom").lower()
    alignment = {"bottom": 2, "middle": 5, "top": 8}.get(pos_key, 2)
    margin_v_pct = float(cfg.get("marginV")) / 100.0 if cfg.get("marginV") is not None else 0.06
    margin_v = max(16, int(round(h * (margin_v_pct if pos_key != "middle" else 0.0))))
    margin_h = max(28, int(round(w * 0.05)))

    primary_color = _hex_to_ass_color(cfg.get("textColor"), 1.0, "&H00FFFFFF")
    secondary_text_color = _hex_to_ass_color(cfg.get("secondaryColor"), 1.0, "&H00F2E6DC")

    style_key = str(cfg.get("style") or "box").lower()
    if style_key == "outline":
        border_style = 1
        outline_px = (
            max(0, int(round(float(cfg["outlineWidth"]) * (base_dim / 1080.0))))
            if cfg.get("outlineWidth") is not None
            else max(2, round(font_size * 0.07))
        )
        shadow_px = (
            max(0, int(round(float(cfg["shadowDepth"]) * (base_dim / 1080.0))))
            if cfg.get("shadowDepth") is not None
            else max(1, round(font_size * 0.04))
        )
        outline_color = _hex_to_ass_color(cfg.get("outlineColor"), 1.0, "&H0010141A")
        back_color = "&H96000000"
    else:
        # Clean broadcast semi-opaque box behind legible text (ASS BorderStyle=3 uses OutlineColour as box color)
        border_style = 3
        box_opacity = float(cfg.get("boxOpacity")) if cfg.get("boxOpacity") is not None else 0.78
        box_ass = _hex_to_ass_color(cfg.get("boxColor"), box_opacity, "&H38120E0C")
        outline_px = max(8, round(font_size * 0.22))
        shadow_px = 0
        outline_color = box_ass
        back_color = box_ass

    encoding = 178 if is_rtl_lang(target_lang) else 1
    header = "\n".join(
        [
            "[Script Info]",
            "ScriptType: v4.00+",
            f"PlayResX: {w}",
            f"PlayResY: {h}",
            "WrapStyle: 2",
            "ScaledBorderAndShadow: yes",
            "",
            "[V4+ Styles]",
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
            f"Style: Main,Vazirmatn FD,{font_size},{primary_color},&H0000FFFF,{outline_color},{back_color},{bold_flag},0,0,0,100,100,0,0,{border_style},{outline_px},{shadow_px},{alignment},{margin_h},{margin_h},{margin_v},{encoding}",
            f"Style: Secondary,Vazirmatn FD,{secondary_size},{secondary_text_color},&H0000FFFF,{outline_color},{back_color},0,0,0,0,100,100,0,0,{border_style},{max(2, outline_px - 2)},{shadow_px},{alignment},{margin_h},{margin_h},{margin_v},1",
            "",
            "[Events]",
            "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        ]
    )

    events: list[str] = []
    for cue in cues or []:
        st = format_ass_time(cue["start"])
        en = format_ass_time(cue["end"])
        tgt = str(cue.get("translatedText") or "").strip()
        src = str(cue.get("sourceText") or "").strip()
        primary = tgt or src
        if not primary:
            continue

        if is_rtl_text(primary):
            primary_fmt = f"\u202B{_escape_ass_text(primary)}\u202C"
        else:
            primary_fmt = _escape_ass_text(primary)

        if track == "bilingual" and tgt and src:
            sec_fmt = f"\u202B{_escape_ass_text(src)}\u202C" if is_rtl_text(src) else _escape_ass_text(src)
            line_text = f"{primary_fmt}\\N{{\\rSecondary}}{sec_fmt}"
        else:
            line_text = primary_fmt

        events.append(f"Dialogue: 0,{st},{en},Main,,0,0,0,,{line_text}")

    return header + "\n" + "\n".join(events) + "\n"


# ===== FFMPEG MEDIA PROBE & SUBTITLE BURN/MUX =====
def probe_media(media_path: Path) -> dict[str, Any]:
    """Probe duration, resolution, and stream kind for video or audio files via ffprobe or ffmpeg."""
    return probe_media_info(media_path, SUPPORTED_VIDEO_EXTS)


def export_subtitled_video(
    video_path: Path,
    cues: list[dict[str, Any]],
    output_dir: Path,
    fonts_dir: Path,
    mode: str = "hardsub",
    track: str = "translated",
    target_lang: str = "fa",
    style_cfg: dict[str, Any] | None = None,
    on_progress: Callable[[dict[str, Any]], None] | None = None,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any]:
    """Burn (Hardsub) or mux (Softsub) subtitles onto a video via FFmpeg with live SSE progress."""
    ffmpeg = require_ffmpeg_exe()

    src_p = Path(video_path).resolve()
    if not src_p.is_file():
        raise FileNotFoundError(f"فایل ویدیوی ورودی یافت نشد: {src_p}")

    out_dir = Path(output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    meta = probe_media(src_p)
    duration_s = max(0.1, float(meta.get("duration") or 0.1))

    mode_n = "softsub" if str(mode).lower() == "softsub" else "hardsub"
    track_n = "bilingual" if str(track).lower() == "bilingual" else "translated"
    lang_code = "fas" if target_lang == "fa" else "eng"

    with tempfile.TemporaryDirectory(prefix="tp_subvid_") as td:
        td_p = Path(td)
        if mode_n == "softsub":
            srt_file = td_p / "subs.srt"
            srt_file.write_text(format_srt(cues, mode=track_n), encoding="utf-8")
            ext = ".mkv" if src_p.suffix.lower() in (".mkv", ".webm") else ".mp4"
            out_file = out_dir / f"subtitled_soft_{track_n}{ext}"
            sub_codec = "srt" if ext == ".mkv" else "mov_text"
            cmd = [
                ffmpeg,
                "-nostdin",
                "-y",
                "-i",
                str(src_p),
                "-i",
                str(srt_file),
                "-map",
                "0:v",
                "-map",
                "0:a?",
                "-map",
                "1:0",
                "-c:v",
                "copy",
                "-c:a",
                "copy",
                "-c:s",
                sub_codec,
                f"-metadata:s:s:0",
                f"language={lang_code}",
                "-disposition:s:0",
                "default",
                "-progress",
                "pipe:1",
                str(out_file),
            ]
            run_cwd = td_p
        else:
            # Copy font files into local ASCII temp dir to avoid Windows filter path escaping pitfalls
            local_fonts = td_p / "fonts"
            local_fonts.mkdir(exist_ok=True)
            fdir = Path(fonts_dir)
            if fdir.is_dir():
                for tf in fdir.glob("*.ttf"):
                    shutil.copy2(tf, local_fonts / tf.name)

            ass_file = td_p / "subs.ass"
            w = int(meta.get("width") or 1920)
            h = int(meta.get("height") or 1080)
            ass_content = format_ass_for_hardsub(
                cues,
                track=track_n,
                target_lang=target_lang,
                style_cfg=style_cfg,
                play_res=(w, h),
            )
            ass_file.write_text(ass_content, encoding="utf-8")

            out_file = out_dir / f"subtitled_hard_{track_n}.mp4"
            cmd = [
                ffmpeg,
                "-nostdin",
                "-y",
                "-i",
                str(src_p),
                "-vf",
                "ass=subs.ass:fontsdir=fonts",
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                "-crf",
                "20",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-movflags",
                "+faststart",
                "-progress",
                "pipe:1",
                str(out_file),
            ]
            run_cwd = td_p

        if on_progress:
            label = "چسباندن زیرنویس (Hardsub)" if mode_n == "hardsub" else "افزودن ترک زیرنویس (Softsub)"
            on_progress({"stage": f"شروع {label} با FFmpeg...", "progress": 5, "eta_s": None})

        proc = subprocess.Popen(
            cmd,
            cwd=str(run_cwd),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        started = time.monotonic()
        stderr_chunks: list[bytes] = []

        def _drain_stderr() -> None:
            if proc.stderr is None:
                return
            try:
                while True:
                    chunk = proc.stderr.read(4096)
                    if not chunk:
                        break
                    stderr_chunks.append(chunk)
                    if len(stderr_chunks) > 64:
                        del stderr_chunks[:32]
            except Exception:
                pass

        stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
        stderr_thread.start()

        def _watch_cancel() -> None:
            if cancel_event is None:
                return
            while proc.poll() is None:
                if cancel_event.is_set():
                    proc.terminate()
                    break
                time.sleep(0.1)

        watcher = threading.Thread(target=_watch_cancel, daemon=True) if cancel_event else None
        if watcher:
            watcher.start()

        try:
            assert proc.stdout is not None
            for raw_ln in iter(proc.stdout.readline, b""):
                if cancel_event and cancel_event.is_set():
                    proc.terminate()
                    raise RuntimeError("خروجی ویدیوی زیرنویس‌دار لغو شد.")
                ln = raw_ln.decode("utf-8", errors="replace").strip()
                if ln.startswith("out_time_us=") or ln.startswith("out_time_ms="):
                    val = ln.split("=", 1)[1].strip()
                    if val.isdigit():
                        cur_s = int(val) / 1_000_000.0
                        frac = max(0.0, min(0.99, cur_s / duration_s))
                        elapsed = max(0.01, time.monotonic() - started)
                        eta = int(round((elapsed / max(frac, 0.01)) * (1.0 - frac))) if frac > 0.02 else None
                        if on_progress:
                            on_progress(
                                {
                                    "stage": f"رندر ویدیوی زیرنویس‌دار ({int(frac * 100)}%)...",
                                    "progress": max(5, int(frac * 100)),
                                    "eta_s": eta,
                                }
                            )
            proc.wait()
            stderr_thread.join(timeout=2.0)
            err_txt = b"".join(stderr_chunks).decode("utf-8", errors="replace")[-600:]
        finally:
            if proc.poll() is None:
                proc.kill()
            stderr_thread.join(timeout=1.0)
            if watcher:
                watcher.join(timeout=1.0)

        if cancel_event and cancel_event.is_set():
            out_file.unlink(missing_ok=True)
            raise RuntimeError("خروجی ویدیوی زیرنویس‌دار لغو شد.")
        if proc.returncode != 0 or not out_file.is_file():
            raise RuntimeError(f"خطای FFmpeg در ساخت ویدیوی زیرنویس‌دار: {err_txt}")

    size_mb = round(out_file.stat().st_size / (1024 * 1024), 2)
    return {
        "file": str(out_file),
        "filename": out_file.name,
        "mode": mode_n,
        "track": track_n,
        "size_mb": size_mb,
        "duration_s": round(duration_s, 2),
    }


# ===== PRO SUBTITLE EDITING & QA HELPERS =====
def _reindex_cues(cues: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for i, c in enumerate(cues, start=1):
        item = dict(c)
        item["index"] = i
        item["id"] = f"cue_{i:04d}"
        out.append(item)
    return out


def shift_cues(cues: list[dict[str, Any]], offset_s: float) -> list[dict[str, Any]]:
    """Shift all cue timestamps by offset_s seconds (clamped >= 0.0)."""
    dt = float(offset_s or 0.0)
    out: list[dict[str, Any]] = []
    for c in cues or []:
        s = max(0.0, round(float(c.get("start", 0.0)) + dt, 3))
        dur = max(0.1, float(c.get("end", s + 0.5)) - float(c.get("start", 0.0)))
        e = round(max(s + 0.1, float(c.get("end", s + dur)) + dt), 3)
        item = dict(c)
        item["start"] = s
        item["end"] = e
        out.append(item)
    return _reindex_cues(out)


def merge_cues(cues: list[dict[str, Any]], idx: int) -> list[dict[str, Any]]:
    """Merge cue[idx] with cue[idx + 1]."""
    items = [dict(c) for c in (cues or [])]
    if idx < 0 or idx >= len(items) - 1:
        return _reindex_cues(items)
    a = items[idx]
    b = items[idx + 1]
    a["end"] = round(max(float(a.get("end", 0.0)), float(b.get("end", 0.0))), 3)
    a["sourceText"] = " ".join(x for x in (str(a.get("sourceText") or "").strip(), str(b.get("sourceText") or "").strip()) if x)
    a["translatedText"] = " ".join(x for x in (str(a.get("translatedText") or "").strip(), str(b.get("translatedText") or "").strip()) if x)
    del items[idx + 1]
    return _reindex_cues(items)


def _split_mid_text(text: str) -> tuple[str, str]:
    s = str(text or "").strip()
    if not s:
        return "", ""
    if "\n" in s:
        parts = [p.strip() for p in s.split("\n") if p.strip()]
        if len(parts) >= 2:
            mid = len(parts) // 2
            return "\n".join(parts[:mid]), "\n".join(parts[mid:])
    words = s.split()
    if len(words) < 2:
        return s, ""
    mid = len(words) // 2
    return " ".join(words[:mid]), " ".join(words[mid:])


def split_cue(cues: list[dict[str, Any]], idx: int) -> list[dict[str, Any]]:
    """Split cue[idx] into two sequential cues at midpoint time and text."""
    items = [dict(c) for c in (cues or [])]
    if idx < 0 or idx >= len(items):
        return _reindex_cues(items)
    c = items[idx]
    s = float(c.get("start", 0.0))
    e = max(s + 0.2, float(c.get("end", s + 2.0)))
    mid_t = round((s + e) / 2.0, 3)
    src_a, src_b = _split_mid_text(str(c.get("sourceText") or ""))
    tgt_a, tgt_b = _split_mid_text(str(c.get("translatedText") or ""))
    first = dict(c, start=round(s, 3), end=max(round(s + 0.05, 3), round(mid_t - 0.01, 3)), sourceText=src_a, translatedText=tgt_a)
    second = dict(c, start=mid_t, end=round(e, 3), sourceText=src_b, translatedText=tgt_b)
    items[idx : idx + 1] = [first, second]
    return _reindex_cues(items)


def fix_cue_overlaps(cues: list[dict[str, Any]], min_gap_s: float = 0.02) -> tuple[list[dict[str, Any]], int]:
    """Resolve timestamp overlaps across sorted cues without dropping text."""
    items = [dict(c) for c in (cues or [])]
    fixed = 0
    for i in range(len(items) - 1):
        cur_s = float(items[i].get("start", 0.0))
        cur_e = float(items[i].get("end", cur_s + 0.2))
        nxt_s = float(items[i + 1].get("start", cur_e))
        if cur_e > nxt_s:
            new_e = round(max(cur_s + 0.1, nxt_s - min_gap_s), 3)
            if new_e > nxt_s:
                items[i + 1]["start"] = round(new_e + min_gap_s, 3)
                if float(items[i + 1].get("end", 0.0)) <= items[i + 1]["start"]:
                    items[i + 1]["end"] = round(items[i + 1]["start"] + 0.5, 3)
            items[i]["end"] = new_e
            fixed += 1
    return _reindex_cues(items), fixed


def analyze_subtitle_qa(cues: list[dict[str, Any]], max_cps: float = 20.0) -> dict[str, Any]:
    """Compute CPS (chars/sec), overlap, and untranslated QA diagnostics per cue."""
    untranslated: list[int] = []
    high_cps: list[int] = []
    overlaps: list[int] = []
    cps_values: list[float] = []

    for i, c in enumerate(cues or []):
        s = float(c.get("start", 0.0))
        e = max(s + 0.1, float(c.get("end", s + 0.5)))
        dur = max(0.1, e - s)
        tgt = str(c.get("translatedText") or "").strip()
        src = str(c.get("sourceText") or "").strip()
        active_txt = _HTML_TAG_STRIP_RE.sub("", tgt or src).replace("\n", " ").strip()
        cps = round(len(active_txt) / dur, 1)
        cps_values.append(cps)

        if src and not tgt:
            untranslated.append(i)
        if cps > max_cps:
            high_cps.append(i)
        if i + 1 < len(cues) and e > float(cues[i + 1].get("start", e)) + 0.001:
            overlaps.append(i)

    return {
        "total": len(cues or []),
        "untranslatedCount": len(untranslated),
        "highCpsCount": len(high_cps),
        "overlapCount": len(overlaps),
        "untranslatedIndices": untranslated,
        "highCpsIndices": high_cps,
        "overlapIndices": overlaps,
        "cps": cps_values,
    }


def find_replace_cues(
    cues: list[dict[str, Any]],
    find_str: str,
    replace_str: str,
    field: str = "translated",
    case_sensitive: bool = False,
) -> tuple[list[dict[str, Any]], int]:
    """Replace occurrences across translatedText or sourceText and return (updated_cues, total_replacements)."""
    needle = str(find_str or "")
    if not needle:
        return [dict(c) for c in (cues or [])], 0
    key = "sourceText" if field == "source" else "translatedText"
    pat = re.compile(re.escape(needle), 0 if case_sensitive else re.IGNORECASE)
    total = 0
    out: list[dict[str, Any]] = []
    for c in cues or []:
        item = dict(c)
        val = str(item.get(key) or "")
        new_val, n = pat.subn(lambda _m: str(replace_str or ""), val)
        if n > 0:
            item[key] = new_val
            total += n
        out.append(item)
    return out, total
