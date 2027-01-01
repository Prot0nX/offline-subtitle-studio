"""Persistent settings, global glossary, standalone Gemini keys, and disk usage diagnostics."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import json
import os
import re
import uuid
from pathlib import Path
from typing import Any

# ===== CONFIGURATION =====
DEFAULT_GLOSSARY_PRESETS: list[dict[str, Any]] = [
    {"id": "preset_openai", "source": "OpenAI", "target": "OpenAI", "mode": "keep", "caseSensitive": False},
    {"id": "preset_chatgpt", "source": "ChatGPT", "target": "ChatGPT", "mode": "keep", "caseSensitive": False},
    {"id": "preset_claude", "source": "Claude", "target": "Claude", "mode": "keep", "caseSensitive": False},
    {"id": "preset_gemini", "source": "Gemini", "target": "Gemini", "mode": "keep", "caseSensitive": False},
    {"id": "preset_github", "source": "GitHub", "target": "گیت‌هاب", "mode": "replace", "caseSensitive": False},
    {"id": "preset_youtube", "source": "YouTube", "target": "یوتیوب", "mode": "replace", "caseSensitive": False},
    {"id": "preset_python", "source": "Python", "target": "پایتون", "mode": "replace", "caseSensitive": False},
    {"id": "preset_rust", "source": "Rust", "target": "Rust", "mode": "keep", "caseSensitive": False},
]


# ===== HELPERS =====
def _default_threads() -> int:
    return max(1, min(8, os.cpu_count() or 4))


def _default_pokka_dir(root_dir: Path) -> str:
    env_val = os.environ.get("POKKA_STUDIO_DIR", "").strip()
    if env_val:
        return env_val
    sibling = root_dir.parent / "pokka-voice-studio"
    if (sibling / "gemini_tts.py").is_file():
        return str(sibling.resolve())
    return str(sibling)


def _dir_size_bytes(path: Path) -> tuple[int, int]:
    if not path.exists():
        return 0, 0
    total = 0
    count = 0
    for item in path.rglob("*"):
        if item.is_file():
            try:
                total += item.stat().st_size
                count += 1
            except OSError:
                continue
    return total, count


def _clean_glossary(items: Any) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    if not isinstance(items, list):
        return cleaned
    seen: set[str] = set()
    for raw in items:
        if not isinstance(raw, dict):
            continue
        src = str(raw.get("source") or "").strip()
        if not src:
            continue
        mode = "keep" if str(raw.get("mode") or "").lower() == "keep" else "replace"
        tgt = src if mode == "keep" else (str(raw.get("target") or "").strip() or src)
        cs = bool(raw.get("caseSensitive", False))
        dedup_key = f"{src if cs else src.lower()}|{mode}"
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        gid = re.sub(r"[^a-zA-Z0-9_-]+", "", str(raw.get("id") or ""))[:40] or f"g_{uuid.uuid4().hex[:8]}"
        cleaned.append(
            {
                "id": gid,
                "source": src[:120],
                "target": tgt[:120],
                "mode": mode,
                "caseSensitive": cs,
            }
        )
    return cleaned


def _clean_gemini_keys(items: Any) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    if not isinstance(items, list):
        return cleaned
    seen: set[str] = set()
    for raw in items:
        if not isinstance(raw, dict):
            continue
        key = str(raw.get("key") or "").strip()
        if not key or key in seen:
            continue
        seen.add(key)
        kid = re.sub(r"[^a-zA-Z0-9_-]+", "", str(raw.get("id") or ""))[:40] or f"k_{uuid.uuid4().hex[:8]}"
        label = str(raw.get("label") or "").strip()[:60] or f"کلید {len(cleaned) + 1}"
        cleaned.append({"id": kid, "label": label, "key": key})
    return cleaned


# ===== STORE =====
class SettingsStore:
    def __init__(self, root_dir: Path, data_root: Path) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.data_root = Path(data_root).resolve()
        self.data_root.mkdir(parents=True, exist_ok=True)
        self._path = self.data_root / "settings.json"

    def _defaults(self) -> dict[str, Any]:
        return {
            "pokkaDir": _default_pokka_dir(self.root_dir),
            "threads": _default_threads(),
            "glossary": [],
            "geminiKeys": [],
            "liveOverlay": {},
        }

    def load(self) -> dict[str, Any]:
        base = self._defaults()
        if self._path.is_file():
            try:
                saved = json.loads(self._path.read_text(encoding="utf-8"))
                if isinstance(saved, dict):
                    if isinstance(saved.get("pokkaDir"), str) and saved["pokkaDir"].strip():
                        base["pokkaDir"] = saved["pokkaDir"].strip()
                    if saved.get("threads") is not None:
                        base["threads"] = max(1, min(16, int(saved["threads"])))
                    if "glossary" in saved:
                        base["glossary"] = _clean_glossary(saved["glossary"])
                    if "geminiKeys" in saved:
                        base["geminiKeys"] = _clean_gemini_keys(saved["geminiKeys"])
                    if isinstance(saved.get("liveOverlay"), dict):
                        base["liveOverlay"] = dict(saved["liveOverlay"])
            except Exception:
                pass
        return base

    def public_view(self) -> dict[str, Any]:
        """Return settings safe for frontend (never exposes raw Gemini API secrets)."""
        data = self.load()
        pub = dict(data)
        pub["geminiKeys"] = [
            {
                "id": k["id"],
                "label": k["label"],
                "masked": (k["key"][:6] + "…" + k["key"][-4:]) if len(k["key"]) > 12 else "***",
            }
            for k in data.get("geminiKeys") or []
        ]
        pub["cpuCount"] = os.cpu_count() or 4
        pub["glossaryPresets"] = DEFAULT_GLOSSARY_PRESETS
        return pub

    def save(self, patch: dict[str, Any]) -> dict[str, Any]:
        cur = self.load()
        if "pokkaDir" in patch and isinstance(patch["pokkaDir"], str):
            cur["pokkaDir"] = patch["pokkaDir"].strip() or _default_pokka_dir(self.root_dir)
        if "threads" in patch and patch["threads"] is not None:
            cur["threads"] = max(1, min(16, int(patch["threads"])))
        if "glossary" in patch:
            cur["glossary"] = _clean_glossary(patch["glossary"])
        if "geminiKeys" in patch:
            cur["geminiKeys"] = _clean_gemini_keys(patch["geminiKeys"])
        if "liveOverlay" in patch and isinstance(patch["liveOverlay"], dict):
            cur["liveOverlay"] = dict(patch["liveOverlay"])
        self._write(cur)
        return cur

    def add_gemini_keys(self, raw_keys: str, label: str = "") -> list[dict[str, str]]:
        cur = self.load()
        keys = list(cur.get("geminiKeys") or [])
        existing = {k["key"] for k in keys}
        for line in re.split(r"[\r\n,;]+", str(raw_keys or "")):
            tok = line.strip()
            if not tok or tok in existing:
                continue
            existing.add(tok)
            keys.append(
                {
                    "id": f"k_{uuid.uuid4().hex[:8]}",
                    "label": label.strip()[:60] or f"کلید {len(keys) + 1}",
                    "key": tok,
                }
            )
        cur["geminiKeys"] = keys
        self._write(cur)
        return keys

    def remove_gemini_key(self, key_id: str) -> list[dict[str, str]]:
        cur = self.load()
        cur["geminiKeys"] = [k for k in (cur.get("geminiKeys") or []) if k["id"] != key_id]
        self._write(cur)
        return cur["geminiKeys"]

    def _write(self, data: dict[str, Any]) -> None:
        self.data_root.mkdir(parents=True, exist_ok=True)
        tmp = self.data_root / f".settings.{uuid.uuid4().hex[:8]}.tmp"
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self._path)

    def storage_report(self) -> dict[str, Any]:
        buckets = {
            "translations": self.data_root / "translations",
            "tinyasrModels": self.data_root / "models" / "tinyasr",
            "tinytranslateModels": self.data_root / "models" / "tinytranslate",
        }
        report: dict[str, Any] = {}
        total_bytes = 0
        for name, p in buckets.items():
            sz, cnt = _dir_size_bytes(p)
            total_bytes += sz
            report[name] = {
                "size_mb": round(sz / (1024 * 1024), 2),
                "files": cnt,
            }
        return {
            "dataRoot": str(self.data_root),
            "total_mb": round(total_bytes / (1024 * 1024), 2),
            "buckets": report,
        }

    def cleanup_temp_files(self) -> dict[str, Any]:
        """Remove orphaned .tmp, .part, and upload scratch files inside data/ safely."""
        freed = 0
        removed = 0
        for item in list(self.data_root.rglob("*")):
            if not item.is_file():
                continue
            name = item.name
            if name.endswith((".tmp", ".part")) or name.startswith((".upload_", ".translation.", ".settings.")):
                try:
                    freed += item.stat().st_size
                    item.unlink(missing_ok=True)
                    removed += 1
                except OSError:
                    continue
        return {
            "removedFiles": removed,
            "freed_mb": round(freed / (1024 * 1024), 2),
            "storage": self.storage_report(),
        }
