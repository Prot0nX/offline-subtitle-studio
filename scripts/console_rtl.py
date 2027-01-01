"""Zero-dependency Persian/Arabic shaping & BiDi formatter for Windows terminals.

Uses Python standard library only so it works BEFORE .venv exists.
Applies Arabic Presentation Forms shaping (including Persian letters, Lam-Alef
ligatures, and ZWNJ non-joining boundaries) and UAX #9-compatible visual BiDi
reordering ONLY when writing to an interactive Windows console (TTY).

Non-Windows platforms, piped/redirected logs, and web/SSE outputs remain
untouched logical UTF-8 Unicode.

Environment override:
    SUBTITLE_STUDIO_TERM_BIDI = auto (default) | 1/true/on | 0/false/off
"""

from __future__ import annotations

import os
import re
import shutil
import sys
import textwrap
import unicodedata
from typing import TextIO

# ===== CONSTANTS & SHAPING TABLES =====
ZWNJ = "\u200C"
ZWJ = "\u200D"
TATWEEL = "\u0640"
LAM = "\u0644"

# (isolated, final, initial, medial) — None means the form does not exist.
_SHAPING_FORMS: dict[str, tuple[str, str | None, str | None, str | None]] = {
    # Isolated-only
    "\u0621": ("\uFE80", None, None, None),  # ء
    # Right-joining (isolated, final)
    "\u0622": ("\uFE81", "\uFE82", None, None),  # آ
    "\u0623": ("\uFE83", "\uFE84", None, None),  # أ
    "\u0624": ("\uFE85", "\uFE86", None, None),  # ؤ
    "\u0625": ("\uFE87", "\uFE88", None, None),  # إ
    "\u0627": ("\uFE8D", "\uFE8E", None, None),  # ا
    "\u0629": ("\uFE93", "\uFE94", None, None),  # ة
    "\u062F": ("\uFEA9", "\uFEAA", None, None),  # د
    "\u0630": ("\uFEAB", "\uFEAC", None, None),  # ذ
    "\u0631": ("\uFEAD", "\uFEAE", None, None),  # ر
    "\u0632": ("\uFEAF", "\uFEB0", None, None),  # ز
    "\u0648": ("\uFEED", "\uFEEE", None, None),  # و
    "\u0649": ("\uFEEF", "\uFEF0", None, None),  # ى
    "\u0698": ("\uFB8A", "\uFB8B", None, None),  # ژ
    # Dual-joining (isolated, final, initial, medial)
    "\u0626": ("\uFE89", "\uFE8A", "\uFE8B", "\uFE8C"),  # ئ
    "\u0628": ("\uFE8F", "\uFE90", "\uFE91", "\uFE92"),  # ب
    "\u062A": ("\uFE95", "\uFE96", "\uFE97", "\uFE98"),  # ت
    "\u062B": ("\uFE99", "\uFE9A", "\uFE9B", "\uFE9C"),  # ث
    "\u062C": ("\uFE9D", "\uFE9E", "\uFE9F", "\uFEA0"),  # ج
    "\u062D": ("\uFEA1", "\uFEA2", "\uFEA3", "\uFEA4"),  # ح
    "\u062E": ("\uFEA5", "\uFEA6", "\uFEA7", "\uFEA8"),  # خ
    "\u0633": ("\uFEB1", "\uFEB2", "\uFEB3", "\uFEB4"),  # س
    "\u0634": ("\uFEB5", "\uFEB6", "\uFEB7", "\uFEB8"),  # ش
    "\u0635": ("\uFEB9", "\uFEBA", "\uFEBB", "\uFEBC"),  # ص
    "\u0636": ("\uFEBD", "\uFEBE", "\uFEBF", "\uFEC0"),  # ض
    "\u0637": ("\uFEC1", "\uFEC2", "\uFEC3", "\uFEC4"),  # ط
    "\u0638": ("\uFEC5", "\uFEC6", "\uFEC7", "\uFEC8"),  # ظ
    "\u0639": ("\uFEC9", "\uFECA", "\uFECB", "\uFECC"),  # ع
    "\u063A": ("\uFECD", "\uFECE", "\uFECF", "\uFED0"),  # غ
    "\u0640": (TATWEEL, TATWEEL, TATWEEL, TATWEEL),  # ـ
    "\u0641": ("\uFED1", "\uFED2", "\uFED3", "\uFED4"),  # ف
    "\u0642": ("\uFED5", "\uFED6", "\uFED7", "\uFED8"),  # ق
    "\u0643": ("\uFED9", "\uFEDA", "\uFEDB", "\uFEDC"),  # ك (Arabic)
    "\u0644": ("\uFEDD", "\uFEDE", "\uFEDF", "\uFEE0"),  # ل
    "\u0645": ("\uFEE1", "\uFEE2", "\uFEE3", "\uFEE4"),  # م
    "\u0646": ("\uFEE5", "\uFEE6", "\uFEE7", "\uFEE8"),  # ن
    "\u0647": ("\uFEE9", "\uFEEA", "\uFEEB", "\uFEEC"),  # ه
    "\u064A": ("\uFEF1", "\uFEF2", "\uFEF3", "\uFEF4"),  # ي (Arabic)
    "\u067E": ("\uFB56", "\uFB57", "\uFB58", "\uFB59"),  # پ
    "\u0686": ("\uFB7A", "\uFB7B", "\uFB7C", "\uFB7D"),  # چ
    "\u06A9": ("\uFB8E", "\uFB8F", "\uFB90", "\uFB91"),  # ک (Persian)
    "\u06AF": ("\uFB92", "\uFB93", "\uFB94", "\uFB95"),  # گ
    "\u06CC": ("\uFBFC", "\uFBFD", "\uFBFE", "\uFBFF"),  # ی (Persian)
}

# Mandatory Lam + Alef ligatures: alef_char -> (isolated, final)
_LAM_ALEF_LIGATURES: dict[str, tuple[str, str]] = {
    "\u0622": ("\uFEF5", "\uFEF6"),  # لآ
    "\u0623": ("\uFEF7", "\uFEF8"),  # لأ
    "\u0625": ("\uFEF9", "\uFEFA"),  # لإ
    "\u0627": ("\uFEFB", "\uFEFC"),  # لا
}

_MIRROR_MAP: dict[str, str] = {
    "(": ")",
    ")": "(",
    "[": "]",
    "]": "[",
    "{": "}",
    "}": "{",
    "<": ">",
    ">": "<",
    "\u00AB": "\u00BB",  # « ↔ »
    "\u00BB": "\u00AB",
    "\u2039": "\u203A",  # ‹ ↔ ›
    "\u203A": "\u2039",
}

# Match RTL characters (Arabic/Persian blocks + Presentation Forms-A/B)
_RTL_CHAR_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]")

# Atomic LTR spans that must stay intact left-to-right inside RTL sentences:
# 1. URLs (http(s)://... excluding trailing closing parens/brackets/sentence punctuation)
# 2. CLI flags (--skip-models, -m)
# 3. Dotted filenames/hidden paths (.venv, pyproject.toml, tinytranslate-cli)
# 4. Slash-joined ASCII tokens (fa/en-fa, 1/4)
# 5. European numbers with optional . : , / + % units
_ATOMIC_LTR_RE = re.compile(
    r"(?:"
    r"https?://[^\s)\]>،؛]+"
    r"|(?<![A-Za-z0-9._-])--?[A-Za-z0-9][A-Za-z0-9._-]*"
    r"|(?<![A-Za-z0-9._-])\.[A-Za-z][A-Za-z0-9._-]*"
    r"|[A-Za-z][A-Za-z0-9._-]*(?:/[A-Za-z0-9._-]+)+"
    r"|\d+(?:[.,:/-]\d+)*[+%]?"
    r")"
)
_URL_TRAILING_PUNCT = ".,;:!?"


# ===== ENVIRONMENT & UTF-8 HELPERS =====
def configure_stdio_utf8() -> None:
    """Reconfigure stdout/stderr to UTF-8 with replacement on unencodable chars."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if callable(reconfigure):
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                pass


def utf8_subprocess_env(base: dict[str, str] | None = None) -> dict[str, str]:
    """Return a copy of the environment forcing UTF-8 I/O in Python subprocesses."""
    env = dict(os.environ if base is None else base)
    env.setdefault("PYTHONUTF8", "1")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    return env


def should_use_rtl(stream: TextIO | None = None) -> bool:
    """Return True if Persian shaping/BiDi should be applied for terminal output."""
    override = os.environ.get("SUBTITLE_STUDIO_TERM_BIDI", "auto").strip().lower()
    if override in {"1", "true", "on", "yes"}:
        return True
    if override in {"0", "false", "off", "no"}:
        return False
    if os.name != "nt":
        return False
    target = sys.stdout if stream is None else stream
    try:
        return bool(target.isatty())
    except (AttributeError, ValueError):
        return False


def has_rtl(text: str) -> bool:
    """Return True if text contains any Persian/Arabic script character."""
    return bool(_RTL_CHAR_RE.search(text))


# ===== PERSIAN/ARABIC CONTEXTUAL SHAPING =====
def _is_transparent(ch: str) -> bool:
    """Combining marks (harakat) do not interrupt joining."""
    return ch != ZWNJ and ch != ZWJ and unicodedata.category(ch) == "Mn"


def _connects_to_next(ch: str | None) -> bool:
    if ch is None:
        return False
    if ch == ZWJ:
        return True
    forms = _SHAPING_FORMS.get(ch)
    return forms is not None and forms[2] is not None


def _connects_to_prev(ch: str | None) -> bool:
    if ch is None:
        return False
    if ch == ZWJ:
        return True
    forms = _SHAPING_FORMS.get(ch)
    return forms is not None and forms[1] is not None


def reshape_persian(text: str) -> str:
    """Apply contextual Arabic/Persian shaping and Lam-Alef ligatures.

    ZWNJ (U+200C) acts as a hard non-joining boundary and is stripped afterward
    so monospace Windows consoles do not render an extra blank cell or tofu box.
    """
    if not text or not has_rtl(text):
        return text

    chars = list(text)
    n = len(chars)

    # Precompute base indices skipping transparent combining marks.
    def prev_non_transparent(idx: int) -> str | None:
        j = idx - 1
        while j >= 0 and _is_transparent(chars[j]):
            j -= 1
        return chars[j] if j >= 0 else None

    def next_non_transparent_idx(idx: int) -> int:
        j = idx + 1
        while j < n and _is_transparent(chars[j]):
            j += 1
        return j if j < n else -1

    out: list[str] = []
    i = 0
    while i < n:
        ch = chars[i]

        # ZWNJ enforces a break during look-ahead/look-behind; omit from final output.
        if ch == ZWNJ:
            i += 1
            continue

        # Handle mandatory Lam + Alef ligatures (skipping transparent marks between them).
        if ch == LAM:
            nxt_idx = next_non_transparent_idx(i)
            if nxt_idx != -1 and chars[nxt_idx] in _LAM_ALEF_LIGATURES:
                prev_ch = prev_non_transparent(i)
                isolated_lig, final_lig = _LAM_ALEF_LIGATURES[chars[nxt_idx]]
                out.append(final_lig if _connects_to_next(prev_ch) else isolated_lig)
                # Preserve any combining marks between Lam and Alef.
                for m in range(i + 1, nxt_idx):
                    out.append(chars[m])
                i = nxt_idx + 1
                continue

        forms = _SHAPING_FORMS.get(ch)
        if forms is None:
            out.append(ch)
            i += 1
            continue

        isolated, final, initial, medial = forms
        prev_ch = prev_non_transparent(i)
        nxt_idx = next_non_transparent_idx(i)
        nxt_ch = chars[nxt_idx] if nxt_idx != -1 else None

        join_prev = final is not None and _connects_to_next(prev_ch)
        join_next = initial is not None and _connects_to_prev(nxt_ch)

        if join_prev and join_next and medial is not None:
            out.append(medial)
        elif join_prev and final is not None:
            out.append(final)
        elif join_next and initial is not None:
            out.append(initial)
        else:
            out.append(isolated)
        i += 1

    return "".join(out)


# ===== BIDI VISUAL ORDERING =====
def _bidi_class(ch: str) -> str:
    cls = unicodedata.bidirectional(ch)
    if cls == "AL":
        return "R"
    if cls in {"R", "L", "EN", "AN"}:
        return cls
    if cls in {"ES", "ET", "CS"}:
        return cls
    if cls == "NSM":
        return "NSM"
    return "ON"


def _group_combining_marks(tokens: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Attach combining marks (harakat / tanwin) to their preceding base token."""
    grouped: list[tuple[str, str]] = []
    for tok, cls in tokens:
        if (
            grouped
            and len(tok) == 1
            and (cls == "NSM" or unicodedata.category(tok) == "Mn")
            and not tok.isspace()
        ):
            prev_tok, prev_cls = grouped[-1]
            grouped[-1] = (prev_tok + tok, prev_cls)
        else:
            grouped.append((tok, cls))
    return grouped


def _tokenise_for_bidi(text: str) -> list[tuple[str, str]]:
    """Split text into (token, bidi_class) pairs keeping atomic LTR spans intact."""
    tokens: list[tuple[str, str]] = []
    pos = 0
    n = len(text)
    for match in _ATOMIC_LTR_RE.finditer(text):
        start, end = match.span()
        if start > pos:
            for ch in text[pos:start]:
                tokens.append((ch, _bidi_class(ch)))

        span_txt = text[start:end]
        trailing = ""
        if span_txt.startswith(("http://", "https://")):
            while span_txt and span_txt[-1] in _URL_TRAILING_PUNCT:
                trailing = span_txt[-1] + trailing
                span_txt = span_txt[:-1]

        if span_txt:
            # Pure numeric tokens keep EN so they resolve cleanly around RTL/LTR.
            tok_cls = "EN" if span_txt[0].isdigit() and not any(c.isalpha() for c in span_txt) else "L"
            tokens.append((span_txt, tok_cls))
        for ch in trailing:
            tokens.append((ch, _bidi_class(ch)))
        pos = end

    if pos < n:
        for ch in text[pos:]:
            tokens.append((ch, _bidi_class(ch)))
    return _group_combining_marks(tokens)


def reorder_rtl_line(text: str) -> str:
    """Reorder a single shaped RTL line into visual left-to-right order."""
    if not text or not has_rtl(text):
        return text

    tokens = _tokenise_for_bidi(text)
    if not tokens:
        return text

    # Keep paired brackets in base direction (R) so they mirror properly around both LTR & RTL runs.
    types = [cls for _, cls in tokens]
    m = len(types)

    # Resolve NSM to the preceding token's type (default R).
    for i in range(m):
        if types[i] == "NSM":
            types[i] = types[i - 1] if i > 0 else "R"

    # Weak resolution for European/Arabic number separators (ES/ET/CS).
    for i in range(m):
        if types[i] == "ET":
            left = types[i - 1] if i > 0 else "ON"
            right = types[i + 1] if i + 1 < m else "ON"
            if left == "EN" or right == "EN":
                types[i] = "EN"
            else:
                types[i] = "ON"
        elif types[i] in {"ES", "CS"}:
            left = types[i - 1] if i > 0 else "ON"
            right = types[i + 1] if i + 1 < m else "ON"
            if left == "EN" and right == "EN":
                types[i] = "EN"
            elif types[i] == "CS" and left == "AN" and right == "AN":
                types[i] = "AN"
            else:
                types[i] = "ON"

    # Neutral resolution (ON) under RTL base direction (embedding level 1).
    def strong_for_neutral(cls: str) -> str | None:
        if cls in {"L", "R"}:
            return cls
        if cls in {"EN", "AN"}:
            return "R"
        return None

    i = 0
    while i < m:
        if types[i] != "ON":
            i += 1
            continue
        start = i
        while i < m and types[i] == "ON":
            i += 1
        end = i

        # Search left/right for nearest strong direction; default to base direction R.
        left_strong = "R"
        for k in range(start - 1, -1, -1):
            st = strong_for_neutral(types[k])
            if st is not None:
                left_strong = st
                break

        right_strong = "R"
        for k in range(end, m):
            st = strong_for_neutral(types[k])
            if st is not None:
                right_strong = st
                break

        # Neutral runs that include a mirror bracket (e.g. " (" in "Rust (TinyTranslate)")
        # stay in base RTL direction so spacing around parentheses is never displaced.
        contains_bracket = any(tokens[k][0] in _MIRROR_MAP for k in range(start, end))
        resolved = "R" if contains_bracket else (left_strong if left_strong == right_strong else "R")
        for k in range(start, end):
            types[k] = resolved

    # Assign UAX #9 levels for base RTL level = 1.
    levels = [1 if t == "R" else 2 for t in types]

    # Build mirrored token strings (mirror only at odd levels).
    items: list[tuple[str, int]] = []
    for (tok, _), lvl in zip(tokens, levels):
        if lvl % 2 == 1 and len(tok) == 1 and tok in _MIRROR_MAP:
            items.append((_MIRROR_MAP[tok], lvl))
        else:
            items.append((tok, lvl))

    # UAX #9 Rule L2: reverse contiguous slices from max_level down to 1.
    max_lvl = max(levels)
    for lvl in range(max_lvl, 0, -1):
        idx = 0
        while idx < len(items):
            if items[idx][1] < lvl:
                idx += 1
                continue
            seg_start = idx
            while idx < len(items) and items[idx][1] >= lvl:
                idx += 1
            items[seg_start:idx] = reversed(items[seg_start:idx])

    return "".join(tok for tok, _ in items)


def format_rtl_line(text: str) -> str:
    """Shape and reorder a single logical line for display on a non-BiDi terminal."""
    if not text or not has_rtl(text):
        return text
    return reorder_rtl_line(reshape_persian(text))


# ===== PUBLIC CONSOLE FORMATTING API =====
def terminal_width(default: int = 100) -> int:
    try:
        cols = shutil.get_terminal_size((default, 24)).columns
        return max(40, cols)
    except (OSError, ValueError):
        return default


def format_console_message(
    msg: str,
    prefix: str = "",
    *,
    width: int | None = None,
    force_rtl: bool | None = None,
    stream: TextIO | None = None,
) -> str:
    """Format a console message with an anchored left prefix and RTL-safe wrapping.

    Wraps long lines at word boundaries BEFORE applying shaping/BiDi so
    multi-line Persian messages read naturally from top to bottom.
    """
    use_rtl = should_use_rtl(stream) if force_rtl is None else force_rtl
    if not use_rtl or not has_rtl(msg):
        return f"{prefix}{msg}"

    cols = terminal_width() if width is None else width
    # Leave 1-column safety margin so Windows conhost/WT never auto-wraps mid-glyph.
    wrap_width = max(24, cols - len(prefix) - 1)
    indent = " " * len(prefix)

    out_lines: list[str] = []
    for raw_idx, raw_line in enumerate(msg.split("\n")):
        wrapped = (
            textwrap.wrap(
                raw_line,
                width=wrap_width,
                break_long_words=False,
                break_on_hyphens=False,
            )
            or [""]
        )
        for line_idx, piece in enumerate(wrapped):
            lead = prefix if (raw_idx == 0 and line_idx == 0) else indent
            out_lines.append(f"{lead}{format_rtl_line(piece)}")
    return "\n".join(out_lines)


def print_console(
    msg: str,
    prefix: str = "",
    *,
    flush: bool = True,
    file: TextIO | None = None,
) -> None:
    """Print a message with anchored left prefix and automatic Windows terminal RTL."""
    target = sys.stdout if file is None else file
    print(format_console_message(msg, prefix=prefix, stream=target), file=target, flush=flush)
