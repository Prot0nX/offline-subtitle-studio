"""Unified multi-language catalog for TinyTranslate (82 languages), TinyASR (38 models), TinyLID, and text detection."""

from __future__ import annotations

# ===== DEPENDENCIES / IMPORTS =====
import re
from typing import Any

# ===== CONFIGURATION =====
RTL_LANGS: frozenset[str] = frozenset({"fa", "ar", "he", "ur", "ps", "ku"})

POPULAR_LANG_ORDER: tuple[str, ...] = (
    "fa", "en", "ar", "tr", "de", "fr", "es", "ru", "zh", "ja", "ko", "it", "pt", "hi", "ku", "ur", "nl", "pl", "uk", "he",
)

# All 82 modular languages in dkaraush/tinytranslate (code -> metadata)
# Each language pack consists of {code}.ttpack + {code}_in.ttpack + {code}_out.ttpack (~18 MB compressed)
LANGUAGES: dict[str, dict[str, Any]] = {
    "fa": {"faName": "فارسی", "enName": "Persian", "native": "فارسی", "translateMb": 17.8},
    "en": {"faName": "انگلیسی", "enName": "English", "native": "English", "translateMb": 17.9},
    "ar": {"faName": "عربی", "enName": "Arabic", "native": "العربية", "translateMb": 17.8},
    "tr": {"faName": "ترکی استانبولی", "enName": "Turkish", "native": "Türkçe", "translateMb": 17.8},
    "de": {"faName": "آلمانی", "enName": "German", "native": "Deutsch", "translateMb": 17.9},
    "fr": {"faName": "فرانسوی", "enName": "French", "native": "Français", "translateMb": 17.8},
    "es": {"faName": "اسپانیایی", "enName": "Spanish", "native": "Español", "translateMb": 17.8},
    "ru": {"faName": "روسی", "enName": "Russian", "native": "Русский", "translateMb": 17.9},
    "zh": {"faName": "چینی", "enName": "Chinese", "native": "中文", "translateMb": 17.8},
    "ja": {"faName": "ژاپنی", "enName": "Japanese", "native": "日本語", "translateMb": 17.8},
    "ko": {"faName": "کره‌ای", "enName": "Korean", "native": "한국어", "translateMb": 17.8},
    "it": {"faName": "ایتالیایی", "enName": "Italian", "native": "Italiano", "translateMb": 17.9},
    "pt": {"faName": "پرتغالی", "enName": "Portuguese", "native": "Português", "translateMb": 17.9},
    "hi": {"faName": "هندی", "enName": "Hindi", "native": "हिन्दी", "translateMb": 17.8},
    "ku": {"faName": "کردی", "enName": "Kurdish", "native": "کوردی", "translateMb": 17.8},
    "ur": {"faName": "اردو", "enName": "Urdu", "native": "اردو", "translateMb": 17.8},
    "nl": {"faName": "هلندی", "enName": "Dutch", "native": "Nederlands", "translateMb": 17.9},
    "pl": {"faName": "لهستانی", "enName": "Polish", "native": "Polski", "translateMb": 17.8},
    "uk": {"faName": "اوکراینی", "enName": "Ukrainian", "native": "Українська", "translateMb": 17.8},
    "he": {"faName": "عبری", "enName": "Hebrew", "native": "עברית", "translateMb": 17.8},
    "az": {"faName": "ترکی آذربایجانی", "enName": "Azerbaijani", "native": "Azərbaycan", "translateMb": 17.8},
    "sv": {"faName": "سوئدی", "enName": "Swedish", "native": "Svenska", "translateMb": 17.9},
    "no": {"faName": "نروژی", "enName": "Norwegian", "native": "Norsk", "translateMb": 17.8},
    "da": {"faName": "دانمارکی", "enName": "Danish", "native": "Dansk", "translateMb": 17.8},
    "fi": {"faName": "فنلاندی", "enName": "Finnish", "native": "Suomi", "translateMb": 17.9},
    "el": {"faName": "یونانی", "enName": "Greek", "native": "Ελληνικά", "translateMb": 17.9},
    "cs": {"faName": "چکی", "enName": "Czech", "native": "Čeština", "translateMb": 17.8},
    "sk": {"faName": "اسلواکی", "enName": "Slovak", "native": "Slovenčina", "translateMb": 17.8},
    "hu": {"faName": "مجاری", "enName": "Hungarian", "native": "Magyar", "translateMb": 17.9},
    "ro": {"faName": "رومانیایی", "enName": "Romanian", "native": "Română", "translateMb": 17.8},
    "bg": {"faName": "بلغاری", "enName": "Bulgarian", "native": "Български", "translateMb": 17.9},
    "sr": {"faName": "صربی", "enName": "Serbian", "native": "Српски", "translateMb": 17.9},
    "hr": {"faName": "کرواتی", "enName": "Croatian", "native": "Hrvatski", "translateMb": 17.8},
    "bs": {"faName": "بوسنیایی", "enName": "Bosnian", "native": "Bosanski", "translateMb": 17.8},
    "sl": {"faName": "اسلوونیایی", "enName": "Slovenian", "native": "Slovenščina", "translateMb": 17.8},
    "mk": {"faName": "مقدونی", "enName": "Macedonian", "native": "Македонски", "translateMb": 17.8},
    "sq": {"faName": "آلبانیایی", "enName": "Albanian", "native": "Shqip", "translateMb": 17.8},
    "id": {"faName": "اندونزیایی", "enName": "Indonesian", "native": "Bahasa Indonesia", "translateMb": 17.8},
    "ms": {"faName": "مالایی", "enName": "Malay", "native": "Bahasa Melayu", "translateMb": 17.8},
    "vi": {"faName": "ویتنامی", "enName": "Vietnamese", "native": "Tiếng Việt", "translateMb": 17.8},
    "th": {"faName": "تایلندی", "enName": "Thai", "native": "ไทย", "translateMb": 17.9},
    "bn": {"faName": "بنگالی", "enName": "Bengali", "native": "বাংলা", "translateMb": 17.8},
    "ta": {"faName": "تامیلی", "enName": "Tamil", "native": "தமிழ்", "translateMb": 17.8},
    "te": {"faName": "تلوگو", "enName": "Telugu", "native": "తెలుగు", "translateMb": 17.8},
    "mr": {"faName": "مراتی", "enName": "Marathi", "native": "मराठी", "translateMb": 17.8},
    "gu": {"faName": "گجراتی", "enName": "Gujarati", "native": "ગુજરાતી", "translateMb": 17.8},
    "kn": {"faName": "کانادایی", "enName": "Kannada", "native": "ಕನ್ನಡ", "translateMb": 17.8},
    "ml": {"faName": "مالایالم", "enName": "Malayalam", "native": "മലയാളം", "translateMb": 17.8},
    "pa": {"faName": "پنجابی", "enName": "Punjabi", "native": "ਪੰਜਾਬੀ", "translateMb": 17.8},
    "ps": {"faName": "پشتو", "enName": "Pashto", "native": "پښتو", "translateMb": 17.8},
    "hy": {"faName": "ارمنی", "enName": "Armenian", "native": "Հայերեն", "translateMb": 17.8},
    "ka": {"faName": "گرجی", "enName": "Georgian", "native": "ქართული", "translateMb": 17.8},
    "tg": {"faName": "تاجیکی", "enName": "Tajik", "native": "Тоҷикӣ", "translateMb": 17.8},
    "uz": {"faName": "ازبکی", "enName": "Uzbek", "native": "Oʻzbek", "translateMb": 17.8},
    "kk": {"faName": "قزاقی", "enName": "Kazakh", "native": "Қазақ", "translateMb": 17.8},
    "ky": {"faName": "قرقیزی", "enName": "Kyrgyz", "native": "Кыргызча", "translateMb": 17.8},
    "tk": {"faName": "ترکمنی", "enName": "Turkmen", "native": "Türkmen", "translateMb": 17.8},
    "tt": {"faName": "تاتاری", "enName": "Tatar", "native": "Татар", "translateMb": 17.8},
    "ba": {"faName": "باشقیری", "enName": "Bashkir", "native": "Башҡорт", "translateMb": 17.8},
    "be": {"faName": "بلاروسی", "enName": "Belarusian", "native": "Беларуская", "translateMb": 17.9},
    "ca": {"faName": "کاتالان", "enName": "Catalan", "native": "Català", "translateMb": 17.8},
    "gl": {"faName": "گالیسی", "enName": "Galician", "native": "Galego", "translateMb": 17.8},
    "cy": {"faName": "ولزی", "enName": "Welsh", "native": "Cymraeg", "translateMb": 17.8},
    "et": {"faName": "استونیایی", "enName": "Estonian", "native": "Eesti", "translateMb": 17.8},
    "lt": {"faName": "لیتوانیایی", "enName": "Lithuanian", "native": "Lietuvių", "translateMb": 17.8},
    "lv": {"faName": "لتونیایی", "enName": "Latvian", "native": "Latviešu", "translateMb": 17.8},
    "is": {"faName": "ایسلندی", "enName": "Icelandic", "native": "Íslenska", "translateMb": 17.8},
    "af": {"faName": "آفریکانس", "enName": "Afrikaans", "native": "Afrikaans", "translateMb": 17.8},
    "am": {"faName": "امهری", "enName": "Amharic", "native": "አማርኛ", "translateMb": 17.8},
    "so": {"faName": "سومالیایی", "enName": "Somali", "native": "Soomaali", "translateMb": 17.8},
    "mt": {"faName": "مالتی", "enName": "Maltese", "native": "Malti", "translateMb": 17.8},
    "mn": {"faName": "مغولی", "enName": "Mongolian", "native": "Монгол", "translateMb": 17.8},
    "my": {"faName": "برمه‌ای", "enName": "Burmese", "native": "မြန်မာ", "translateMb": 17.8},
    "km": {"faName": "خمر", "enName": "Khmer", "native": "ខ្មែរ", "translateMb": 17.9},
    "lo": {"faName": "لائوسی", "enName": "Lao", "native": "ລາວ", "translateMb": 17.8},
    "ne": {"faName": "نپالی", "enName": "Nepali", "native": "नेपाली", "translateMb": 17.8},
    "si": {"faName": "سینهالی", "enName": "Sinhala", "native": "සිංහල", "translateMb": 17.8},
    "or": {"faName": "اودیا", "enName": "Odia", "native": "ଓଡ଼ିଆ", "translateMb": 17.8},
    "as": {"faName": "آسامی", "enName": "Assamese", "native": "অসমীয়া", "translateMb": 17.8},
    "jv": {"faName": "جاوه‌ای", "enName": "Javanese", "native": "Jawa", "translateMb": 17.8},
    "tl": {"faName": "تاگالوگ", "enName": "Tagalog", "native": "Tagalog", "translateMb": 17.8},
    "yue": {"faName": "کانتونی", "enName": "Cantonese", "native": "粵語", "translateMb": 17.8},
}

# All 38 TinyASR speech models on HuggingFace TelegramMessenger/TinyASR
ASR_MODELS: dict[str, dict[str, Any]] = {
    "fa": {"langs": ["fa"], "sizeMb": 35.8},
    "en-fa": {"langs": ["en", "fa"], "sizeMb": 30.1},
    "ar": {"langs": ["ar"], "sizeMb": 31.3},
    "tr-az": {"langs": ["tr", "az"], "sizeMb": 31.3},
    "fr-de": {"langs": ["fr", "de"], "sizeMb": 32.3},
    "en-es-it-pt": {"langs": ["en", "es", "it", "pt"], "sizeMb": 32.2},
    "en-ru-uk": {"langs": ["en", "ru", "uk"], "sizeMb": 33.4},
    "zh": {"langs": ["zh"], "sizeMb": 37.2},
    "yue": {"langs": ["yue"], "sizeMb": 39.7},
    "ja": {"langs": ["ja"], "sizeMb": 38.8},
    "ko": {"langs": ["ko"], "sizeMb": 37.8},
    "hi-mr-ur": {"langs": ["hi", "mr", "ur"], "sizeMb": 31.8},
    "ku": {"langs": ["ku"], "sizeMb": 36.8},
    "he": {"langs": ["he"], "sizeMb": 37.8},
    "nl-sv-no-da-is-af": {"langs": ["nl", "sv", "no", "da", "is", "af"], "sizeMb": 38.3},
    "pl-cs-sk": {"langs": ["pl", "cs", "sk"], "sizeMb": 31.8},
    "bg-sr-hr-bs-sl-mk": {"langs": ["bg", "sr", "hr", "bs", "sl", "mk"], "sizeMb": 36.8},
    "hu-fi-et": {"langs": ["hu", "fi", "et"], "sizeMb": 37.8},
    "ro-sq": {"langs": ["ro", "sq"], "sizeMb": 36.8},
    "id-ms": {"langs": ["id", "ms"], "sizeMb": 31.3},
    "vi": {"langs": ["vi"], "sizeMb": 36.8},
    "th-lo": {"langs": ["th", "lo"], "sizeMb": 36.8},
    "el": {"langs": ["el"], "sizeMb": 35.8},
    "ta-te-kn-ml": {"langs": ["ta", "te", "kn", "ml"], "sizeMb": 38.7},
    "gu-bn-pa-si-or-as": {"langs": ["gu", "bn", "pa", "si", "or", "as"], "sizeMb": 38.3},
    "bn": {"langs": ["bn"], "sizeMb": 35.8},
    "ka-hy": {"langs": ["ka", "hy"], "sizeMb": 36.8},
    "kk-ky": {"langs": ["kk", "ky"], "sizeMb": 37.8},
    "lt-lv": {"langs": ["lt", "lv"], "sizeMb": 36.8},
    "tt-ba": {"langs": ["tt", "ba"], "sizeMb": 37.8},
    "am": {"langs": ["am"], "sizeMb": 36.7},
    "be": {"langs": ["be"], "sizeMb": 36.8},
    "mn": {"langs": ["mn"], "sizeMb": 36.7},
    "my": {"langs": ["my"], "sizeMb": 35.8},
    "tg": {"langs": ["tg"], "sizeMb": 36.7},
    "tk": {"langs": ["tk"], "sizeMb": 36.8},
    "uz": {"langs": ["uz"], "sizeMb": 34.2},
    "en-km": {"langs": ["en", "km"], "sizeMb": 30.1},
}

# Preferred default ASR model when installing a language
_PREFERRED_ASR_FOR_LANG: dict[str, str] = {
    "fa": "fa",
    "en": "en-fa",
    "bn": "bn",
}


# ===== HELPERS =====
def normalize_lang_code(code: str | None, default: str = "en") -> str:
    """Normalize ISO 639-1 / BCP-47 language codes (e.g. 'uz-Cyrl' -> 'uz', 'ku-Sorani' -> 'ku')."""
    raw = str(code or "").strip().lower().replace("_", "-")
    if not raw:
        return default
    if raw in LANGUAGES:
        return raw
    base = raw.split("-", 1)[0]
    if base in LANGUAGES:
        return base
    aliases = {"iw": "he", "in": "id", "nb": "no", "nn": "no", "fil": "tl", "zh-cn": "zh", "zh-tw": "zh", "cmn": "zh"}
    if raw in aliases:
        return aliases[raw]
    if base in aliases:
        return aliases[base]
    return default


def is_valid_lang(code: str | None) -> bool:
    raw = str(code or "").strip().lower().replace("_", "-")
    if raw in LANGUAGES:
        return True
    base = raw.split("-", 1)[0]
    return base in LANGUAGES


def is_rtl_lang(code: str | None) -> bool:
    return normalize_lang_code(code, default="en") in RTL_LANGS


def default_target_for(source_lang: str) -> str:
    """Smart target language default: Persian for any non-Persian source, English for Persian."""
    src = normalize_lang_code(source_lang, default="en")
    return "en" if src == "fa" else "fa"


def asr_models_for_lang(lang: str) -> list[str]:
    """Return all TinyASR model keys that can transcribe `lang`, preferred first."""
    code = normalize_lang_code(lang, default="")
    if not code:
        return []
    matches = [k for k, meta in ASR_MODELS.items() if code in meta["langs"]]
    pref = _PREFERRED_ASR_FOR_LANG.get(code)
    if pref and pref in matches:
        matches.remove(pref)
        matches.insert(0, pref)
    else:
        # Prefer dedicated single-language model or smallest family bundle
        matches.sort(key=lambda k: (len(ASR_MODELS[k]["langs"]), ASR_MODELS[k]["sizeMb"]))
    return matches


def best_asr_model_for_lang(lang: str, installed_models: list[str] | set[str] | None = None) -> str | None:
    """Choose the best TinyASR model key for `lang`, preferring an already-installed compatible model."""
    candidates = asr_models_for_lang(lang)
    if not candidates:
        return None
    if installed_models:
        inst_set = set(installed_models)
        # If user has dedicated model (e.g. `fa`) prefer it over bilingual `en-fa`
        for c in candidates:
            if c in inst_set:
                return c
    return candidates[0]


def get_lang_info(code: str) -> dict[str, Any]:
    norm = normalize_lang_code(code, default="en")
    meta = LANGUAGES[norm]
    asr_cands = asr_models_for_lang(norm)
    primary_asr = asr_cands[0] if asr_cands else None
    return {
        "code": norm,
        "faName": meta["faName"],
        "enName": meta["enName"],
        "native": meta["native"],
        "rtl": norm in RTL_LANGS,
        "popular": norm in POPULAR_LANG_ORDER,
        "popularRank": POPULAR_LANG_ORDER.index(norm) if norm in POPULAR_LANG_ORDER else 999,
        "translateMb": meta["translateMb"],
        "asrSupported": primary_asr is not None,
        "asrModel": primary_asr,
        "asrModels": asr_cands,
        "asrMb": ASR_MODELS[primary_asr]["sizeMb"] if primary_asr else 0.0,
    }


def list_all_languages() -> list[dict[str, Any]]:
    items = [get_lang_info(code) for code in LANGUAGES]
    items.sort(key=lambda x: (x["popularRank"], x["faName"]))
    return items


# ===== OFFLINE TEXT / SUBTITLE LANGUAGE DETECTION =====
_RE_LATIN_WORDS = re.compile(r"[A-Za-zÀ-ÖØ-öø-ÿğşıİöüçÇĞŞÖÜ]+")

_LATIN_STOPWORDS: dict[str, set[str]] = {
    "en": {"the", "and", "is", "are", "was", "were", "that", "this", "with", "for", "you", "have", "from", "they", "not"},
    "de": {"der", "die", "das", "und", "ist", "nicht", "ich", "sie", "ein", "eine", "mit", "auf", "für", "auch", "sich"},
    "fr": {"le", "la", "les", "des", "est", "une", "que", "pour", "dans", "pas", "vous", "nous", "avec", "sur", "qui"},
    "es": {"el", "la", "los", "las", "que", "una", "por", "para", "con", "como", "pero", "más", "esto", "está", "son"},
    "it": {"il", "lo", "la", "gli", "che", "non", "per", "una", "con", "sono", "anche", "come", "questo", "della", "nel"},
    "pt": {"que", "não", "uma", "para", "com", "por", "mais", "como", "mas", "dos", "das", "isso", "está", "são", "você"},
    "tr": {"bir", "ve", "bu", "için", "ile", "olan", "çok", "daha", "gibi", "ama", "değil", "var", "ben", "sen", "olarak"},
    "nl": {"het", "een", "van", "dat", "niet", "voor", "zijn", "met", "maar", "ook", "naar", "bij", "deze", "heeft", "aan"},
    "pl": {"nie", "się", "jest", "jak", "ale", "tylko", "tego", "oraz", "przez", "dla", "który", "może", "bardzo", "czy"},
    "id": {"yang", "dan", "ini", "untuk", "dengan", "tidak", "dari", "pada", "adalah", "akan", "juga", "atau", "dalam"},
}


def detect_text_language(text: str) -> str:
    """Fast offline script + stopword language detector for subtitles and plain text."""
    s = str(text or "").strip()
    if not s:
        return "en"

    counts = {
        "arabic_script": 0,
        "persian_only": 0,
        "arabic_only": 0,
        "urdu_only": 0,
        "kurdish_only": 0,
        "hebrew": 0,
        "cyrillic": 0,
        "ukrainian_only": 0,
        "cjk": 0,
        "kana": 0,
        "hangul": 0,
        "devanagari": 0,
        "greek": 0,
        "thai": 0,
        "armenian": 0,
        "georgian": 0,
        "latin": 0,
        "turkish_chars": 0,
        "german_chars": 0,
    }

    for ch in s:
        cp = ord(ch)
        if 0x0600 <= cp <= 0x06FF or 0x0750 <= cp <= 0x077F or 0xFB50 <= cp <= 0xFDFF:
            counts["arabic_script"] += 1
            if ch in "پچژگیک":
                counts["persian_only"] += 1
            elif ch in "ةيأإؤىك":
                counts["arabic_only"] += 1
            elif ch in "ٹڈڑںےھ":
                counts["urdu_only"] += 1
            elif ch in "ڵڕڤێۆە":
                counts["kurdish_only"] += 1
        elif 0x0590 <= cp <= 0x05FF:
            counts["hebrew"] += 1
        elif 0x0400 <= cp <= 0x04FF:
            counts["cyrillic"] += 1
            if ch in "іїєґІЇЄҐ":
                counts["ukrainian_only"] += 1
        elif 0x3040 <= cp <= 0x30FF:
            counts["kana"] += 1
        elif 0xAC00 <= cp <= 0xD7AF:
            counts["hangul"] += 1
        elif 0x4E00 <= cp <= 0x9FFF:
            counts["cjk"] += 1
        elif 0x0900 <= cp <= 0x097F:
            counts["devanagari"] += 1
        elif 0x0370 <= cp <= 0x03FF:
            counts["greek"] += 1
        elif 0x0E00 <= cp <= 0x0E7F:
            counts["thai"] += 1
        elif 0x0530 <= cp <= 0x058F:
            counts["armenian"] += 1
        elif 0x10A0 <= cp <= 0x10FF:
            counts["georgian"] += 1
        elif ("A" <= ch <= "Z") or ("a" <= ch <= "z") or (0x00C0 <= cp <= 0x024F):
            counts["latin"] += 1
            if ch in "ğışİçöüĞİŞÇÖÜ":
                counts["turkish_chars"] += 1
            if ch in "ßäöüÄÖÜ":
                counts["german_chars"] += 1

    # Non-Latin dominant scripts first
    if counts["kana"] >= 2:
        return "ja"
    if counts["hangul"] >= 2:
        return "ko"
    if counts["cjk"] >= 2:
        return "zh"
    if counts["hebrew"] >= 2:
        return "he"
    if counts["devanagari"] >= 2:
        return "hi"
    if counts["greek"] >= 2:
        return "el"
    if counts["thai"] >= 2:
        return "th"
    if counts["armenian"] >= 2:
        return "hy"
    if counts["georgian"] >= 2:
        return "ka"
    if counts["cyrillic"] >= 2:
        return "uk" if counts["ukrainian_only"] >= 2 else "ru"

    if counts["arabic_script"] >= 2 and counts["arabic_script"] >= counts["latin"] * 0.4:
        if counts["urdu_only"] >= 2:
            return "ur"
        if counts["kurdish_only"] >= 2:
            return "ku"
        if counts["persian_only"] >= 1 and counts["persian_only"] >= counts["arabic_only"]:
            return "fa"
        if counts["arabic_only"] >= 2 and counts["persian_only"] == 0:
            return "ar"
        return "fa"

    # Latin script: disambiguate via common stopwords + diacritics
    words = [w.lower() for w in _RE_LATIN_WORDS.findall(s)]
    if words:
        scores: dict[str, float] = {}
        for lang, stops in _LATIN_STOPWORDS.items():
            scores[lang] = float(sum(1 for w in words if w in stops))
        if counts["turkish_chars"] >= 2:
            scores["tr"] = scores.get("tr", 0.0) + 1.5
        if counts["german_chars"] >= 2:
            scores["de"] = scores.get("de", 0.0) + 1.2
        best_lang, best_score = max(scores.items(), key=lambda kv: kv[1])
        if best_score >= 2.0:
            return best_lang

    return "en"
