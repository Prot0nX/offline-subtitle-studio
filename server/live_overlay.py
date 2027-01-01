"""Standalone native Always-on-Top floating subtitle overlay window (Windows tkinter + Win32).

Supports 2-line smart roll-up captions (top row: previous finished sentence held for
reading with smooth color fade-out; middle row: active live sentence with optional
smooth word-by-word reveal or clean line-by-line updates; bottom row: source language
line in bilingual mode). Controlled via NDJSON commands on stdin.
"""

from __future__ import annotations

import ctypes
import json
import os
import queue
import sys
import threading
import time
from pathlib import Path
from typing import Any

DEFAULT_OVERLAY_CONFIG: dict[str, Any] = {
    "preset": "cinema",
    "fontSize": 24,
    "textColor": "#ffffff",
    "secondaryColor": "#cbd5e1",
    "bgColor": "#0f0f11",
    "opacity": 0.88,
    "maxLines": 2,
    "bilingual": True,
    "displayMode": "bilingual",
    "revealMode": "word",  # "word" | "line"
    "holdSec": 4.5,  # base reading hold time (2.0..8.0s), scaled by sentence length
    "width": 860,
    "x": None,
    "y": None,
    "clickThrough": False,
    "autoHideSec": 6,
}

# Win32 constants
_GWL_EXSTYLE = -20
_WS_EX_LAYERED = 0x00080000
_WS_EX_TRANSPARENT = 0x00000020
_WS_EX_TOPMOST = 0x00000008
_WS_EX_NOACTIVATE = 0x08000000
_MOD_CONTROL = 0x0002
_MOD_SHIFT = 0x0004
_WM_HOTKEY = 0x0312
_HOTKEY_ID = 0x4F53  # 'OS'
_FR_PRIVATE = 0x10

_FADE_WINDOW_SEC = 0.85
_PREV_BASE_ALPHA = 0.74


def compute_reading_hold_sec(text: str, base_hold_sec: float = 4.5) -> float:
    """Compute a comfortable reading-hold duration scaled by sentence length (~18 chars/s)."""
    base = max(2.0, min(8.0, float(base_hold_sec or 4.5)))
    chars = len(" ".join(str(text or "").split()))
    if chars == 0:
        return round(base, 2)
    scale = base / 4.5
    raw = (1.8 + chars / 18.0) * scale
    lo = max(2.0, base * 0.65)
    hi = max(7.5, base * 1.55)
    return round(max(lo, min(hi, raw)), 2)


def _emit_stdout(payload: dict[str, Any]) -> None:
    try:
        sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception:
        pass


def _load_private_fonts(fonts_dir: Path) -> bool:
    """Register bundled VazirmatnFD TTF files privately for this process on Windows."""
    if os.name != "nt" or not fonts_dir.is_dir():
        return False
    loaded = False
    try:
        gdi32 = ctypes.windll.gdi32
        for name in (
            "Vazirmatn-FD-Regular.ttf",
            "Vazirmatn-FD-Medium.ttf",
            "Vazirmatn-FD-SemiBold.ttf",
            "Vazirmatn-FD-Bold.ttf",
        ):
            fp = fonts_dir / name
            if fp.is_file():
                res = gdi32.AddFontResourceExW(str(fp), _FR_PRIVATE, 0)
                if res > 0:
                    loaded = True
    except Exception:
        return False
    return loaded


def _is_rtl_text(text: str) -> bool:
    return any("\u0600" <= ch <= "\u06FF" or "\u0750" <= ch <= "\u077F" for ch in text)


def _resolve_display_mode(cfg: dict[str, Any]) -> str:
    dm = str(cfg.get("displayMode") or "").strip().lower()
    if dm in ("translated", "bilingual", "source"):
        return dm
    return "bilingual" if cfg.get("bilingual", True) else "translated"


def _resolve_reveal_mode(cfg: dict[str, Any]) -> str:
    rm = str(cfg.get("revealMode") or "").strip().lower()
    return "line" if rm == "line" else "word"


def _parse_hex(color: str, fallback: tuple[int, int, int] = (255, 255, 255)) -> tuple[int, int, int]:
    s = str(color or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return fallback
    try:
        return int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)
    except ValueError:
        return fallback


def _blend_hex(fg_hex: str, bg_hex: str, ratio: float) -> str:
    r = max(0.0, min(1.0, float(ratio)))
    fr, fg, fb = _parse_hex(fg_hex, (255, 255, 255))
    br, bg, bb = _parse_hex(bg_hex, (15, 15, 17))
    cr = int(round(fr * r + br * (1.0 - r)))
    cg = int(round(fg * r + bg * (1.0 - r)))
    cb = int(round(fb * r + bb * (1.0 - r)))
    return f"#{cr:02x}{cg:02x}{cb:02x}"


def _format_display_text(text: str, max_lines: int) -> str:
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return ""
    # Trim cleanly on word boundaries only if extraordinarily long
    max_chars = max(72, int(max_lines) * 76)
    if len(clean) > max_chars:
        words = clean.split()
        kept: list[str] = []
        total = 0
        for w in reversed(words):
            if total + len(w) + 1 > max_chars - 2 and kept:
                break
            kept.append(w)
            total += len(w) + 1
        clean = "… " + " ".join(reversed(kept))
    if _is_rtl_text(clean):
        return f"\u202B{clean}\u202C"
    return clean


def _step_word_reveal(shown: list[str], target: list[str], *, fast_catchup: bool = False) -> list[str]:
    """Advance displayed words smoothly toward `target` while locking common prefix."""
    if shown == target:
        return target
    if not target:
        return []
    lcp = 0
    lim = min(len(shown), len(target))
    while lcp < lim and shown[lcp] == target[lcp]:
        lcp += 1
    if lcp == len(shown):
        step = 2 if (fast_catchup and len(target) - len(shown) > 5) else 1
        return target[: min(len(target), len(shown) + step)]
    if len(target) <= len(shown):
        return target
    # Minor mid-sentence rewrite: lock stable prefix and jump to current visible length without shrinking backward
    base_len = max(lcp + 1, min(len(target), len(shown)))
    return target[:base_len]


def _set_win32_click_through(hwnd: int, enabled: bool) -> None:
    if os.name != "nt" or not hwnd:
        return
    try:
        user32 = ctypes.windll.user32
        style = user32.GetWindowLongW(hwnd, _GWL_EXSTYLE)
        style |= _WS_EX_LAYERED | _WS_EX_TOPMOST
        if enabled:
            style |= _WS_EX_TRANSPARENT | _WS_EX_NOACTIVATE
        else:
            style &= ~_WS_EX_TRANSPARENT
            style &= ~_WS_EX_NOACTIVATE
        user32.SetWindowLongW(hwnd, _GWL_EXSTYLE, style)
        # SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED
        user32.SetWindowPos(hwnd, -1, 0, 0, 0, 0, 0x0002 | 0x0001 | 0x0010 | 0x0020)
    except Exception:
        pass


def run_overlay_app() -> None:
    import tkinter as tk
    import tkinter.font as tkfont

    root_dir = Path(__file__).resolve().parent.parent
    fonts_dir = root_dir / "assets" / "fonts"
    _load_private_fonts(fonts_dir)

    cmd_queue: queue.Queue[dict[str, Any] | None] = queue.Queue()

    def _stdin_reader() -> None:
        for line in sys.stdin:
            s = line.strip()
            if not s:
                continue
            try:
                cmd_queue.put(json.loads(s))
            except Exception:
                continue
        cmd_queue.put(None)

    threading.Thread(target=_stdin_reader, daemon=True).start()

    root = tk.Tk()
    root.title("Offline Subtitle Studio — Live Captions")
    root.overrideredirect(True)
    root.attributes("-topmost", True)

    available_families = set(tkfont.families(root))
    font_family = "Vazirmatn FD" if "Vazirmatn FD" in available_families else (
        "Vazirmatn" if "Vazirmatn" in available_families else "Tahoma"
    )

    cfg: dict[str, Any] = dict(DEFAULT_OVERLAY_CONFIG)
    screen_w = root.winfo_screenwidth()
    screen_h = root.winfo_screenheight()
    now0 = time.monotonic()

    state: dict[str, Any] = {
        "prev_source": "",
        "prev_translated": "",
        "prev_seq": -1,
        "prev_expires_at": 0.0,
        "prev_last_fg": "",
        "active_source": "Live System Audio Captions — Drag to move · Ctrl+Shift+L to lock",
        "active_translated": "آمادهٔ دریافت صدای سیستم...",
        "active_partial": False,
        "active_seq": 0,
        "active_hold_until": now0 + 5.0,
        "target_words": ["آمادهٔ", "دریافت", "صدای", "سیستم..."],
        "shown_words": ["آمادهٔ", "دریافت", "صدای", "سیستم..."],
        "last_word_tick": now0,
        "last_text_ts": now0,
        "hidden_for_silence": False,
        "drag_x": 0,
        "drag_y": 0,
        "hwnd": 0,
        "hotkey_registered": False,
    }

    container = tk.Frame(root, bg=cfg["bgColor"], bd=0, highlightthickness=1, highlightbackground="#2e3138")
    container.pack(fill="both", expand=True)

    grip_row = tk.Frame(container, bg=cfg["bgColor"], height=16)
    grip_row.pack(fill="x", padx=12, pady=(5, 0))

    status_lbl = tk.Label(
        grip_row,
        text="OS Live · Drag to move · Ctrl+Shift+L Lock",
        bg=cfg["bgColor"],
        fg="#8c939f",
        font=(font_family, 8),
        anchor="w",
    )
    status_lbl.pack(side="left")

    close_lbl = tk.Label(
        grip_row,
        text="✕",
        bg=cfg["bgColor"],
        fg="#8c939f",
        font=(font_family, 9, "bold"),
        cursor="hand2",
        padx=4,
    )
    close_lbl.pack(side="right")

    # Top row: previous completed sentence (roll-up slot with smooth color fade-out)
    prev_lbl = tk.Label(
        container,
        text="",
        bg=cfg["bgColor"],
        fg=_blend_hex(cfg["textColor"], cfg["bgColor"], _PREV_BASE_ALPHA),
        font=(font_family, max(11, int(round(int(cfg["fontSize"]) * 0.84)))),
        justify="center",
        wraplength=int(cfg["width"]) - 36,
        padx=18,
        pady=2,
    )

    # Middle/Main row: current active sentence (bold, crisp, word-by-word or line-by-line)
    active_lbl = tk.Label(
        container,
        text=state["active_translated"],
        bg=cfg["bgColor"],
        fg=cfg["textColor"],
        font=(font_family, int(cfg["fontSize"]), "bold"),
        justify="center",
        wraplength=int(cfg["width"]) - 36,
        padx=18,
        pady=4,
    )
    active_lbl.pack(fill="x", pady=(2, 4))

    # Bottom row: source language line (only visible in bilingual mode)
    source_lbl = tk.Label(
        container,
        text=state["active_source"],
        bg=cfg["bgColor"],
        fg=cfg["secondaryColor"],
        font=(font_family, max(10, int(round(int(cfg["fontSize"]) * 0.64)))),
        justify="center",
        wraplength=int(cfg["width"]) - 36,
        padx=18,
        pady=2,
    )
    source_lbl.pack(fill="x", pady=(0, 8))

    def _get_hwnd() -> int:
        if os.name != "nt":
            return 0
        try:
            root.update_idletasks()
            hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
            return int(hwnd or root.winfo_id())
        except Exception:
            return 0

    def _pick_slot_text(src: str, tr: str) -> str:
        dm = _resolve_display_mode(cfg)
        if dm == "source":
            return src.strip()
        if dm == "translated":
            return tr.strip()
        return (tr or src).strip()

    def _place_window() -> None:
        w = max(380, min(screen_w - 40, int(cfg.get("width") or 860)))
        wrap = w - 36
        prev_lbl.configure(wraplength=wrap)
        active_lbl.configure(wraplength=wrap)
        source_lbl.configure(wraplength=wrap)
        root.update_idletasks()
        req_h = max(72, container.winfo_reqheight())
        x = cfg.get("x")
        y = cfg.get("y")
        if x is None or y is None:
            x = max(16, (screen_w - w) // 2)
            # Bottom-anchored so when prev_lbl appears/fades out, active_lbl stays rock-steady!
            y = max(40, screen_h - req_h - 84)
        else:
            x = max(0, min(screen_w - 120, int(x)))
            y = max(0, min(screen_h - 60, int(y)))
        root.geometry(f"{w}x{req_h}+{x}+{y}")

    def _sync_target_words(snap_immediately: bool = False) -> None:
        target_str = _pick_slot_text(state["active_source"], state["active_translated"])
        words = target_str.split() if target_str else []
        state["target_words"] = words
        if snap_immediately or _resolve_reveal_mode(cfg) == "line" or not words:
            state["shown_words"] = list(words)
        else:
            # Ensure at least first word shows immediately on a brand-new sentence
            if not state["shown_words"] and words:
                state["shown_words"] = [words[0]]

    def _render_slots(now: float) -> None:
        dm = _resolve_display_mode(cfg)
        max_lines = max(1, min(3, int(cfg.get("maxLines") or 2)))
        bg = str(cfg.get("bgColor") or "#0f0f11")
        fg = str(cfg.get("textColor") or "#ffffff")

        # 1. Previous line (top roll-up slot with reading hold + smooth fade)
        prev_raw = _pick_slot_text(state["prev_source"], state["prev_translated"])
        remaining_prev = state["prev_expires_at"] - now
        show_prev = bool(prev_raw) and remaining_prev > 0.0
        if show_prev:
            prev_fmt = _format_display_text(prev_raw, max(1, max_lines))
            if remaining_prev < _FADE_WINDOW_SEC:
                t = max(0.0, remaining_prev / _FADE_WINDOW_SEC)
                alpha = _PREV_BASE_ALPHA * (t * t)
            else:
                alpha = _PREV_BASE_ALPHA
            prev_fg = _blend_hex(fg, bg, alpha)
            prev_lbl.configure(text=prev_fmt, fg=prev_fg)
            state["prev_last_fg"] = prev_fg
            if not prev_lbl.winfo_ismapped():
                prev_lbl.pack(fill="x", before=active_lbl, pady=(2, 0))
        else:
            if prev_lbl.winfo_ismapped():
                prev_lbl.pack_forget()
            if state["prev_source"] or state["prev_translated"]:
                if remaining_prev <= 0.0:
                    state["prev_source"] = ""
                    state["prev_translated"] = ""

        # 2. Active line (middle bold slot)
        active_str = " ".join(state["shown_words"]).strip()
        active_fmt = _format_display_text(active_str, max_lines)
        active_lbl.configure(text=active_fmt or " ")

        # 3. Source line (bottom slot, ONLY in bilingual mode)
        src_clean = str(state["active_source"] or "").strip()
        show_src = dm == "bilingual" and bool(src_clean) and src_clean != active_str
        if show_src:
            source_lbl.configure(text=_format_display_text(src_clean, max(1, max_lines - 1)))
            if not source_lbl.winfo_ismapped():
                source_lbl.pack(fill="x", after=active_lbl, pady=(0, 8))
        else:
            if source_lbl.winfo_ismapped():
                source_lbl.pack_forget()

        has_any_text = bool(active_str or show_prev or show_src)
        if state["hidden_for_silence"] and has_any_text:
            state["hidden_for_silence"] = False
            root.deiconify()
            root.attributes("-topmost", True)
            root.attributes("-alpha", max(0.25, min(1.0, float(cfg.get("opacity", 0.88)))))
            if state["hwnd"]:
                _set_win32_click_through(state["hwnd"], bool(cfg.get("clickThrough", False)))

        _place_window()

    def _apply_style() -> None:
        bg = str(cfg.get("bgColor") or "#0f0f11")
        fg = str(cfg.get("textColor") or "#ffffff")
        sec_fg = str(cfg.get("secondaryColor") or "#cbd5e1")
        fsize = max(12, min(56, int(cfg.get("fontSize") or 24)))
        prev_size = max(11, int(round(fsize * 0.84)))
        sec_size = max(10, int(round(fsize * 0.64)))
        op = max(0.25, min(1.0, float(cfg.get("opacity", 0.88))))
        locked = bool(cfg.get("clickThrough", False))

        container.configure(bg=bg, highlightbackground="#fdbc00" if locked else "#2e3138")
        grip_row.configure(bg=bg)
        status_lbl.configure(
            bg=bg,
            text="🔒 Click-Through Locked (Ctrl+Shift+L)" if locked else "OS Live · Drag to move · Ctrl+Shift+L Lock",
            fg="#fdbc00" if locked else "#8c939f",
        )
        close_lbl.configure(bg=bg)
        prev_lbl.configure(bg=bg, font=(font_family, prev_size))
        active_lbl.configure(bg=bg, fg=fg, font=(font_family, fsize, "bold"))
        source_lbl.configure(bg=bg, fg=sec_fg, font=(font_family, sec_size))

        _sync_target_words(snap_immediately=True)
        if not state["hidden_for_silence"]:
            root.attributes("-alpha", op)
        _render_slots(time.monotonic())
        if state["hwnd"]:
            _set_win32_click_through(state["hwnd"], locked)

    def _start_drag(event: Any) -> None:
        if cfg.get("clickThrough"):
            return
        state["drag_x"] = event.x_root - root.winfo_x()
        state["drag_y"] = event.y_root - root.winfo_y()

    def _on_drag(event: Any) -> None:
        if cfg.get("clickThrough"):
            return
        nx = event.x_root - state["drag_x"]
        ny = event.y_root - state["drag_y"]
        root.geometry(f"+{nx}+{ny}")

    def _end_drag(_event: Any) -> None:
        if cfg.get("clickThrough"):
            return
        cfg["x"] = root.winfo_x()
        cfg["y"] = root.winfo_y()
        _emit_stdout({"event": "moved", "x": cfg["x"], "y": cfg["y"]})

    for w in (container, grip_row, status_lbl, prev_lbl, active_lbl, source_lbl):
        w.bind("<ButtonPress-1>", _start_drag)
        w.bind("<B1-Motion>", _on_drag)
        w.bind("<ButtonRelease-1>", _end_drag)

    def _on_close(_event: Any = None) -> None:
        _emit_stdout({"event": "closed"})
        root.destroy()

    close_lbl.bind("<Button-1>", _on_close)

    hotkey_events: queue.Queue[bool] = queue.Queue()

    def _hotkey_listener() -> None:
        if os.name != "nt":
            return
        try:
            user32 = ctypes.windll.user32
            if not user32.RegisterHotKey(None, _HOTKEY_ID, _MOD_CONTROL | _MOD_SHIFT, ord("L")):
                return
            state["hotkey_registered"] = True

            class _MSG(ctypes.Structure):
                _fields_ = [
                    ("hwnd", ctypes.c_void_p),
                    ("message", ctypes.c_uint),
                    ("wParam", ctypes.c_size_t),
                    ("lParam", ctypes.c_ssize_t),
                    ("time", ctypes.c_uint),
                    ("pt_x", ctypes.c_long),
                    ("pt_y", ctypes.c_long),
                ]

            msg = _MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) != 0:
                if msg.message == _WM_HOTKEY and msg.wParam == _HOTKEY_ID:
                    hotkey_events.put(True)
        except Exception:
            pass

    threading.Thread(target=_hotkey_listener, daemon=True).start()

    def _handle_stage(item: dict[str, Any], now: float) -> None:
        prev_obj = item.get("prev")
        active_obj = item.get("active")
        base_hold = float(cfg.get("holdSec", 4.5))

        if isinstance(prev_obj, dict) and (prev_obj.get("source") or prev_obj.get("translated")):
            new_seq = int(prev_obj.get("seq", -1))
            if new_seq != state["prev_seq"] or (
                str(prev_obj.get("translated") or "") != state["prev_translated"]
                and str(prev_obj.get("source") or "") != state["prev_source"]
            ):
                state["prev_source"] = str(prev_obj.get("source") or "")
                state["prev_translated"] = str(prev_obj.get("translated") or "")
                state["prev_seq"] = new_seq
                p_txt = _pick_slot_text(state["prev_source"], state["prev_translated"])
                hold_s = float(prev_obj.get("holdSec") or compute_reading_hold_sec(p_txt, base_hold))
                state["prev_expires_at"] = now + max(1.8, hold_s)
        elif prev_obj is None and "prev" in item and not item.get("keepPrev"):
            # Explicit clear of prev
            state["prev_source"] = ""
            state["prev_translated"] = ""
            state["prev_expires_at"] = 0.0

        if isinstance(active_obj, dict):
            is_partial = bool(active_obj.get("partial", False))
            # In line-by-line mode, ignore partial active text updates so nothing redraws mid-sentence
            if is_partial and _resolve_reveal_mode(cfg) == "line":
                pass
            else:
                src_in = str(active_obj.get("source") or "")
                tr_in = str(active_obj.get("translated") or "")
                new_aseq = int(active_obj.get("seq", state["active_seq"]))
                seq_changed = new_aseq != state["active_seq"]
                if seq_changed:
                    state["shown_words"] = []
                    state["active_translated"] = tr_in
                elif tr_in or not is_partial:
                    state["active_translated"] = tr_in
                state["active_source"] = src_in
                state["active_partial"] = is_partial
                state["active_seq"] = new_aseq
                _sync_target_words(snap_immediately=not is_partial and _resolve_reveal_mode(cfg) == "line")
                a_txt = _pick_slot_text(state["active_source"], state["active_translated"])
                if a_txt:
                    hold_s = float(active_obj.get("holdSec") or compute_reading_hold_sec(a_txt, base_hold))
                    state["active_hold_until"] = now + max(1.8, hold_s)
                    state["last_text_ts"] = now

    def _poll() -> None:
        now = time.monotonic()
        dirty = False

        try:
            while True:
                item = cmd_queue.get_nowait()
                if item is None or item.get("cmd") == "quit":
                    root.destroy()
                    return
                cmd = item.get("cmd")
                if cmd == "config":
                    cfg.update(item.get("config") or {})
                    _apply_style()
                elif cmd == "stage":
                    _handle_stage(item, now)
                    dirty = True
                elif cmd == "caption":
                    # Backward-compatible single-caption command
                    src_in = str(item.get("source") or item.get("secondary") or "")
                    tr_in = str(item.get("translated") or item.get("primary") or "")
                    is_partial = bool(item.get("partial", False))
                    if not (is_partial and _resolve_reveal_mode(cfg) == "line"):
                        state["active_source"] = src_in
                        if tr_in or not is_partial:
                            state["active_translated"] = tr_in
                        state["active_partial"] = is_partial
                        _sync_target_words(snap_immediately=_resolve_reveal_mode(cfg) == "line")
                        state["last_text_ts"] = now
                        state["active_hold_until"] = now + compute_reading_hold_sec(
                            _pick_slot_text(src_in, tr_in), float(cfg.get("holdSec", 4.5))
                        )
                        dirty = True
                elif cmd == "clear":
                    state["prev_source"] = ""
                    state["prev_translated"] = ""
                    state["prev_expires_at"] = 0.0
                    state["active_source"] = ""
                    state["active_translated"] = ""
                    state["target_words"] = []
                    state["shown_words"] = []
                    dirty = True
        except queue.Empty:
            pass

        try:
            while True:
                hotkey_events.get_nowait()
                cfg["clickThrough"] = not bool(cfg.get("clickThrough", False))
                _apply_style()
                _emit_stdout({"event": "clickThrough", "value": bool(cfg["clickThrough"])})
        except queue.Empty:
            pass

        # Smooth word-by-word reveal ticker (~50ms per newly arrived word)
        if state["shown_words"] != state["target_words"]:
            interval = 0.038 if not state["active_partial"] else 0.052
            if now - state["last_word_tick"] >= interval:
                state["shown_words"] = _step_word_reveal(
                    state["shown_words"],
                    state["target_words"],
                    fast_catchup=not state["active_partial"],
                )
                state["last_word_tick"] = now
                dirty = True

        # Smooth fade animation tick for previous line during final 0.85s or expiry
        if state["prev_expires_at"] > 0.0:
            rem = state["prev_expires_at"] - now
            if rem <= _FADE_WINDOW_SEC:
                dirty = True

        if dirty:
            _render_slots(now)

        # Auto-hide on silence ONLY after active & previous reading hold timers finish
        hide_sec = float(cfg.get("autoHideSec") or 0)
        if hide_sec > 0 and not state["hidden_for_silence"]:
            ready_to_hide_at = max(
                state["last_text_ts"] + hide_sec,
                state["prev_expires_at"],
                state["active_hold_until"],
            )
            if now >= ready_to_hide_at:
                state["hidden_for_silence"] = True
                root.withdraw()

        root.after(40, _poll)

    _apply_style()
    state["hwnd"] = _get_hwnd()
    if state["hwnd"]:
        _set_win32_click_through(state["hwnd"], bool(cfg.get("clickThrough", False)))
    _emit_stdout({"event": "ready", "font": font_family})
    root.after(40, _poll)
    root.mainloop()


if __name__ == "__main__":
    run_overlay_app()
