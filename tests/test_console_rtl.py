"""Unit tests for pure-stdlib Persian/Arabic terminal shaping and BiDi ordering."""

from __future__ import annotations

import io
import sys
import unicodedata
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parent.parent / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import console_rtl  # noqa: E402


def test_shaping_table_codepoints_are_valid_arabic_presentation_forms() -> None:
    """Every mapped glyph must be a valid assigned Unicode codepoint."""
    for base, forms in console_rtl._SHAPING_FORMS.items():
        assert len(base) == 1
        for form in forms:
            if form is not None:
                assert len(form) == 1
                assert unicodedata.category(form) != "Cn"
    for base, (iso, fin) in console_rtl._LAM_ALEF_LIGATURES.items():
        assert unicodedata.category(iso) != "Cn"
        assert unicodedata.category(fin) != "Cn"


def test_persian_contextual_shaping_and_ligatures() -> None:
    # سلام -> initial س + medial ل + final ا + isolated م
    assert console_rtl.reshape_persian("سلام") == "\uFEB3\uFEFC\uFEE1"
    # لا isolated vs بلا final
    assert console_rtl.reshape_persian("لا") == "\uFEFB"
    assert console_rtl.reshape_persian("بلا") == "\uFE91\uFEFC"
    # لآ / لأ / لإ ligatures
    assert console_rtl.reshape_persian("لآ") == "\uFEF5"
    assert console_rtl.reshape_persian("لأ") == "\uFEF7"
    assert console_rtl.reshape_persian("لإ") == "\uFEF9"
    # Persian-specific letters: پ چ ژ گ ک ی
    shaped = console_rtl.reshape_persian("پچگکی")
    assert len(shaped) == 5
    assert "\uFB58" in shaped  # initial پ
    assert "\uFB7D" in shaped  # medial چ
    assert "\uFB95" in shaped  # medial گ
    assert "\uFB91" in shaped  # medial ک
    assert "\uFBFD" in shaped  # final ی


def test_zwnj_breaks_joining_and_is_stripped() -> None:
    # وابستگی‌ها: ی must be final/isolated (NOT medial), ه must be initial, ZWNJ removed.
    shaped = console_rtl.reshape_persian("وابستگی\u200Cها")
    assert "\u200C" not in shaped
    # Last char of "وابستگی" is final ی (U+FBFD), followed by initial ه (U+FEEB)
    assert "\uFBFD\uFEEB" in shaped
    # می‌توانی: initial ه/ی broken cleanly before ت
    shaped2 = console_rtl.reshape_persian("می\u200Cتوانی")
    assert "\u200C" not in shaped2
    assert "\uFBFD\uFE97" in shaped2


def test_bidi_preserves_ltr_tokens_urls_flags_and_brackets() -> None:
    # URL must stay intact left-to-right
    out_url = console_rtl.format_rtl_line("Rust را از https://rustup.rs/ نصب کنید.")
    assert "https://rustup.rs/" in out_url
    assert out_url.startswith(".")

    # Dotted path inside parentheses stays (.venv)
    out_venv = console_rtl.format_rtl_line("1/4 بررسی محیط مجازی پایتون (.venv)")
    assert "(.venv)" in out_venv
    assert out_venv.endswith("1/4")

    # CLI flag stays intact
    out_flag = console_rtl.format_rtl_line("با پرچم --skip-models رد شد.")
    assert "--skip-models" in out_flag

    # Mixed en ⇄ fa inside parentheses stays LTR
    out_lang = console_rtl.format_rtl_line("مدل‌های TinyTranslate (en ⇄ fa) آماده هستند.")
    assert "TinyTranslate" in out_lang
    assert "en ⇄ fa" in out_lang
    assert "(en ⇄ fa)" in out_lang

    # Slash-joined language codes & numbers stay intact
    out_asr = console_rtl.format_rtl_line("TinyASR fa/en-fa آماده است.")
    assert "TinyASR" in out_asr
    assert "fa/en-fa" in out_asr

    # IP + port URL keeps digits and colons in LTR order
    out_addr = console_rtl.format_rtl_line("آدرس پنل وب: http://127.0.0.1:7875")
    assert "http://127.0.0.1:7875" in out_addr

    # Space between English word and parenthesized LTR span must stay between them
    out_rust = console_rtl.format_rtl_line("2/4 بررسی باینری‌های بومی Rust (TinyTranslate + TinyASR)")
    assert "(TinyTranslate + TinyASR) Rust " in out_rust
    assert ")Rust" not in out_rust

    out_tr = console_rtl.format_rtl_line("مدل‌های TinyTranslate (en ⇄ fa) آماده هستند.")
    assert "(en ⇄ fa) TinyTranslate " in out_tr

    # Combining marks (tanwin ً) must stay attached AFTER their base glyph
    out_tanwin = console_rtl.format_rtl_line("مجدداً")
    assert "\uFE8D\u064B" in out_tanwin  # isolated ا (after د) followed by tanwin
    assert "\u064B\uFE8D" not in out_tanwin


def test_bidi_empty_and_english_lines_unchanged() -> None:
    assert console_rtl.format_rtl_line("") == ""
    eng = "Using CPython 3.13.18 at .venv"
    assert console_rtl.format_rtl_line(eng) == eng


def test_format_console_message_anchors_prefix_and_wraps_before_bidi() -> None:
    long_msg = (
        "دانلود خودکار مدل‌ها با خطا مواجه شد (احتمالاً نبود اینترنت). "
        "برنامه همچنان قابل اجراست و مدل‌ها را بعداً از نوار بالای پنل می‌توانید نصب کنید."
    )
    formatted = console_rtl.format_console_message(long_msg, prefix="  [WARN] ", width=56, force_rtl=True)
    lines = formatted.split("\n")
    assert len(lines) >= 2
    assert lines[0].startswith("  [WARN] ")
    # Continuation lines are indented to align under the message body
    assert lines[1].startswith(" " * len("  [WARN] "))
    # First line contains the shaped & visually reversed opening word "دانلود", not the last word
    first_word = console_rtl.reshape_persian("دانلود")[::-1]
    last_word = console_rtl.reshape_persian("کنید")[::-1]
    assert first_word in lines[0]
    assert last_word in lines[-1]
    assert lines[0].endswith(first_word)


def test_should_use_rtl_gating(monkeypatch) -> None:
    class FakeTTY(io.StringIO):
        def isatty(self) -> bool:
            return True

    class FakePipe(io.StringIO):
        def isatty(self) -> bool:
            return False

    monkeypatch.setenv("SUBTITLE_STUDIO_TERM_BIDI", "1")
    assert console_rtl.should_use_rtl(FakePipe()) is True

    monkeypatch.setenv("SUBTITLE_STUDIO_TERM_BIDI", "0")
    assert console_rtl.should_use_rtl(FakeTTY()) is False

    monkeypatch.setenv("SUBTITLE_STUDIO_TERM_BIDI", "auto")
    monkeypatch.setattr(console_rtl.os, "name", "posix")
    assert console_rtl.should_use_rtl(FakeTTY()) is False

    monkeypatch.setattr(console_rtl.os, "name", "nt")
    assert console_rtl.should_use_rtl(FakeTTY()) is True
    assert console_rtl.should_use_rtl(FakePipe()) is False
