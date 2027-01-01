"""Standalone native Always-on-Top floating subtitle overlay window (Windows tkinter + Win32).

Spawned as a lightweight child process by server/live_captions.py and controlled
via NDJSON lines on stdin. Reports user drag positions and global hotkey
(Ctrl+Shift+L) click-through toggles back via NDJSON lines on stdout.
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


def _format_display_text(text: str, max_lines: int) -> str:
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return ""
    # Trim very long rolling stream strings to keep the bottom lines fresh
    max_chars = max(55, int(max_lines) * 62)
    if len(clean) > max_chars:
        clean = "… " + clean[-(max_chars - 2) :].lstrip()
    if _is_rtl_text(clean):
        return f"\u202B{clean}\u202C"
    return clean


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

    # Resolve font family (Vazirmatn FD if loaded, fallback to Tahoma/Segoe UI)
    available_families = set(tkfont.families(root))
    font_family = "Vazirmatn FD" if "Vazirmatn FD" in available_families else (
        "Vazirmatn" if "Vazirmatn" in available_families else "Tahoma"
    )

    cfg: dict[str, Any] = dict(DEFAULT_OVERLAY_CONFIG)
    screen_w = root.winfo_screenwidth()
    screen_h = root.winfo_screenheight()

    state = {
        "source": "Live System Audio Captions — Drag to move · Ctrl+Shift+L to lock",
        "translated": "آمادهٔ دریافت صدای سیستم...",
        "primary": "آمادهٔ دریافت صدای سیستم...",
        "secondary": "Live System Audio Captions — Drag to move · Ctrl+Shift+L to lock",
        "is_partial": False,
        "last_text_ts": time.monotonic(),
        "hidden_for_silence": False,
        "drag_x": 0,
        "drag_y": 0,
        "hwnd": 0,
        "hotkey_registered": False,
    }

    container = tk.Frame(root, bg=cfg["bgColor"], bd=0, highlightthickness=1, highlightbackground="#2e3138")
    container.pack(fill="both", expand=True)

    # Subtle top grip bar (shows lock badge when unlocked; hides visually when click-through locked)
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

    primary_lbl = tk.Label(
        container,
        text=state["primary"],
        bg=cfg["bgColor"],
        fg=cfg["textColor"],
        font=(font_family, int(cfg["fontSize"]), "bold"),
        justify="center",
        wraplength=int(cfg["width"]) - 36,
        padx=18,
        pady=4,
    )
    primary_lbl.pack(fill="x")

    secondary_lbl = tk.Label(
        container,
        text=state["secondary"],
        bg=cfg["bgColor"],
        fg=cfg["secondaryColor"],
        font=(font_family, max(11, int(round(int(cfg["fontSize"]) * 0.66)))),
        justify="center",
        wraplength=int(cfg["width"]) - 36,
        padx=18,
        pady=2,
    )
    secondary_lbl.pack(fill="x", pady=(0, 8))

    def _get_hwnd() -> int:
        if os.name != "nt":
            return 0
        try:
            root.update_idletasks()
            hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
            return int(hwnd or root.winfo_id())
        except Exception:
            return 0

    def _place_window() -> None:
        w = max(380, min(screen_w - 40, int(cfg.get("width") or 860)))
        primary_lbl.configure(wraplength=w - 36)
        secondary_lbl.configure(wraplength=w - 36)
        root.update_idletasks()
        req_h = max(72, container.winfo_reqheight())
        x = cfg.get("x")
        y = cfg.get("y")
        if x is None or y is None:
            x = max(16, (screen_w - w) // 2)
            y = max(40, screen_h - req_h - 84)
        else:
            x = max(0, min(screen_w - 120, int(x)))
            y = max(0, min(screen_h - 60, int(y)))
        root.geometry(f"{w}x{req_h}+{x}+{y}")

    def _resolve_caption_lines() -> tuple[str, str]:
        dm = _resolve_display_mode(cfg)
        src = str(state.get("source") or "").strip()
        tr = str(state.get("translated") or "").strip()
        if dm == "translated":
            return tr, ""
        if dm == "source":
            return src, ""
        pri = tr or src
        sec = src if (tr and src and src != tr) else ""
        return pri, sec

    def _apply_style() -> None:
        bg = str(cfg.get("bgColor") or "#0f0f11")
        fg = str(cfg.get("textColor") or "#ffffff")
        sec_fg = str(cfg.get("secondaryColor") or "#cbd5e1")
        fsize = max(12, min(56, int(cfg.get("fontSize") or 24)))
        sec_size = max(10, int(round(fsize * 0.64)))
        op = max(0.25, min(1.0, float(cfg.get("opacity", 0.88))))
        locked = bool(cfg.get("clickThrough", False))
        dm = _resolve_display_mode(cfg)
        bilingual = dm == "bilingual"

        state["primary"], state["secondary"] = _resolve_caption_lines()
        max_lines = max(1, min(3, int(cfg.get("maxLines") or 2)))
        p_txt = _format_display_text(state["primary"], max_lines)
        s_txt = _format_display_text(state["secondary"], max(1, max_lines - 1)) if bilingual else ""

        container.configure(bg=bg, highlightbackground="#fdbc00" if locked else "#2e3138")
        grip_row.configure(bg=bg)
        status_lbl.configure(
            bg=bg,
            text="🔒 Click-Through Locked (Ctrl+Shift+L)" if locked else "OS Live · Drag to move · Ctrl+Shift+L Lock",
            fg="#fdbc00" if locked else "#8c939f",
        )
        close_lbl.configure(bg=bg)
        primary_lbl.configure(bg=bg, fg=fg, font=(font_family, fsize, "bold"), text=p_txt or " ")
        secondary_lbl.configure(bg=bg, fg=sec_fg, font=(font_family, sec_size), text=s_txt)

        if bilingual and s_txt:
            if not secondary_lbl.winfo_ismapped():
                secondary_lbl.pack(fill="x", pady=(0, 8))
        else:
            if secondary_lbl.winfo_ismapped():
                secondary_lbl.pack_forget()

        if not state["hidden_for_silence"]:
            root.attributes("-alpha", op)
        _place_window()
        if state["hwnd"]:
            _set_win32_click_through(state["hwnd"], locked)

    def _refresh_text() -> None:
        max_lines = max(1, min(3, int(cfg.get("maxLines") or 2)))
        bilingual = _resolve_display_mode(cfg) == "bilingual"
        state["primary"], state["secondary"] = _resolve_caption_lines()
        p_txt = _format_display_text(state["primary"], max_lines)
        s_txt = _format_display_text(state["secondary"], max(1, max_lines - 1)) if bilingual else ""

        primary_lbl.configure(text=p_txt or " ")
        if bilingual and s_txt:
            secondary_lbl.configure(text=s_txt)
            if not secondary_lbl.winfo_ismapped():
                secondary_lbl.pack(fill="x", pady=(0, 8))
        else:
            if secondary_lbl.winfo_ismapped():
                secondary_lbl.pack_forget()

        if state["hidden_for_silence"] and (p_txt or s_txt):
            state["hidden_for_silence"] = False
            root.deiconify()
            root.attributes("-topmost", True)
            root.attributes("-alpha", max(0.25, min(1.0, float(cfg.get("opacity", 0.88)))))
            if state["hwnd"]:
                _set_win32_click_through(state["hwnd"], bool(cfg.get("clickThrough", False)))
        _place_window()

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

    for w in (container, grip_row, status_lbl, primary_lbl, secondary_lbl):
        w.bind("<ButtonPress-1>", _start_drag)
        w.bind("<B1-Motion>", _on_drag)
        w.bind("<ButtonRelease-1>", _end_drag)

    def _on_close(_event: Any = None) -> None:
        _emit_stdout({"event": "closed"})
        root.destroy()

    close_lbl.bind("<Button-1>", _on_close)

    # Register Windows global hotkey Ctrl+Shift+L on a lightweight Win32 message thread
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

    def _poll() -> None:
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
                elif cmd == "caption":
                    if "source" in item or "translated" in item:
                        src_in = str(item.get("source") or "")
                        tr_in = str(item.get("translated") or "")
                        state["source"] = src_in
                        if tr_in or not item.get("partial"):
                            state["translated"] = tr_in
                    else:
                        state["translated"] = str(item.get("primary") or "")
                        state["source"] = str(item.get("secondary") or "")
                    state["primary"], state["secondary"] = _resolve_caption_lines()
                    state["is_partial"] = bool(item.get("partial", False))
                    if state["primary"] or state["secondary"]:
                        state["last_text_ts"] = time.monotonic()
                        _refresh_text()
                elif cmd == "clear":
                    state["source"] = ""
                    state["translated"] = ""
                    state["primary"] = ""
                    state["secondary"] = ""
                    _refresh_text()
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

        # Auto-hide on silence
        hide_sec = float(cfg.get("autoHideSec") or 0)
        if hide_sec > 0 and not state["hidden_for_silence"]:
            if time.monotonic() - state["last_text_ts"] >= hide_sec:
                state["hidden_for_silence"] = True
                root.withdraw()

        root.after(45, _poll)

    _apply_style()
    state["hwnd"] = _get_hwnd()
    if state["hwnd"]:
        _set_win32_click_through(state["hwnd"], bool(cfg.get("clickThrough", False)))
    _emit_stdout({"event": "ready", "font": font_family})
    root.after(45, _poll)
    root.mainloop()


if __name__ == "__main__":
    run_overlay_app()
