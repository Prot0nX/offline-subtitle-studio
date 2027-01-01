"""Native TinyTranslate atomic-token Glossary masking for brand & terminology locking."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import re
from typing import Any

# ===== CONFIGURATION =====
_ASCII_WORD_RE = re.compile(r"^[A-Za-z0-9]")
_ASCII_END_RE = re.compile(r"[A-Za-z0-9]$")
_HTML_TAG_RE = re.compile(r"(<[^>]+>)")
_EMOJI_RESTORE_RE = re.compile(r'<emoji\s+doc-id="tp_g(\d+)">[^<]*</emoji>')


def _compile_rule_pattern(source: str, case_sensitive: bool) -> re.Pattern[str]:
    escaped = re.escape(source)
    prefix = r"(?<![A-Za-z0-9_])" if _ASCII_WORD_RE.search(source) else ""
    suffix = r"(?![A-Za-z0-9_])" if _ASCII_END_RE.search(source) else ""
    flags = 0 if case_sensitive else re.IGNORECASE
    return re.compile(f"{prefix}{escaped}{suffix}", flags)


# ===== CORE MASK / UNMASK =====
def mask_text_with_glossary(
    text: str,
    glossary: list[dict[str, Any]] | None,
    preserve_html: bool = True,
) -> tuple[str, dict[str, str], bool]:
    """
    Replace glossary matches with TinyTranslate's native `<emoji doc-id="tp_gN">*</emoji>`
    atomic slots so the neural model keeps terms intact and places them naturally.

    Returns (masked_text, token_map, needs_html_mode).
    """
    if not text or not glossary:
        return text, {}, False

    rules = [
        r for r in glossary
        if isinstance(r, dict) and str(r.get("source") or "").strip()
    ]
    if not rules:
        return text, {}, False

    # Sort longest source first so multi-word phrases win over sub-words (e.g. "Tak Pulse Studio" before "Tak Pulse")
    rules.sort(key=lambda r: len(str(r.get("source") or "")), reverse=True)
    compiled = [
        (
            _compile_rule_pattern(str(r["source"]).strip(), bool(r.get("caseSensitive", False))),
            str(r["source"]).strip() if r.get("mode") == "keep" else (str(r.get("target") or "").strip() or str(r["source"]).strip()),
        )
        for r in rules
    ]

    token_map: dict[str, str] = {}
    rev_target: dict[str, str] = {}
    next_id = 0

    def _mask_plain_segment(seg: str) -> str:
        nonlocal next_id
        if not seg:
            return seg
        # Mask existing occurrences without double-masking already-inserted <emoji> slots
        out = seg
        for pat, target_val in compiled:
            if next_id >= 28:  # TinyTranslate supports up to 32 atomic <eN> slots; keep 4 spare for real emojis
                break
            if not pat.search(out):
                continue

            def _sub_fn(_m: re.Match[str], tgt: str = target_val) -> str:
                nonlocal next_id
                if tgt in rev_target:
                    return rev_target[tgt]
                if next_id >= 28:
                    return _m.group(0)
                idx = str(next_id)
                next_id += 1
                tag = f'<emoji doc-id="tp_g{idx}">*</emoji>'
                token_map[idx] = tgt
                rev_target[tgt] = tag
                return tag

            # Split around already-inserted <emoji ...> tags so subsequent rules never corrupt them
            parts = _HTML_TAG_RE.split(out)
            rebuilt: list[str] = []
            in_emoji = False
            for part in parts:
                if part.startswith('<emoji doc-id="tp_g'):
                    in_emoji = True
                    rebuilt.append(part)
                elif part == "</emoji>" and in_emoji:
                    in_emoji = False
                    rebuilt.append(part)
                elif in_emoji or (part.startswith("<") and part.endswith(">")):
                    rebuilt.append(part)
                else:
                    rebuilt.append(pat.sub(_sub_fn, part))
            out = "".join(rebuilt)
        return out

    if preserve_html:
        # Only mask text nodes outside existing HTML tags (e.g. <i>...</i>)
        parts = _HTML_TAG_RE.split(text)
        masked = "".join(
            p if (p.startswith("<") and p.endswith(">")) else _mask_plain_segment(p)
            for p in parts
        )
    else:
        masked = _mask_plain_segment(text)

    return masked, token_map, bool(token_map)


def unmask_text_with_glossary(translated: str, token_map: dict[str, str]) -> str:
    """Restore `<emoji doc-id="tp_gN">*</emoji>` atomic tokens to exact glossary targets."""
    if not translated or not token_map:
        return translated

    def _restore(m: re.Match[str]) -> str:
        idx = m.group(1)
        return token_map.get(idx, m.group(0))

    return _EMOJI_RESTORE_RE.sub(_restore, translated)


def mask_batch_with_glossary(
    texts: list[str],
    glossary: list[dict[str, Any]] | None,
    preserve_html: bool = True,
) -> tuple[list[str], list[dict[str, str]], bool]:
    """Mask every text in a batch independently and report whether HTML mode must be enabled."""
    masked_list: list[str] = []
    maps: list[dict[str, str]] = []
    any_masked = False
    for txt in texts:
        m_txt, tmap, used = mask_text_with_glossary(txt, glossary, preserve_html=preserve_html)
        masked_list.append(m_txt)
        maps.append(tmap)
        if used:
            any_masked = True
    return masked_list, maps, any_masked


def unmask_batch_with_glossary(translated_list: list[str], maps: list[dict[str, str]]) -> list[str]:
    return [
        unmask_text_with_glossary(t, maps[i] if i < len(maps) else {})
        for i, t in enumerate(translated_list)
    ]
