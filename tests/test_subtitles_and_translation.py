"""Unit, API, and live end-to-end tests for Offline Subtitle Studio."""

from __future__ import annotations

import json
import subprocess
import threading
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from server.app import ROOT_DIR, create_server
from server.dubbing import create_dubbed_media
from server.ffmpeg_util import find_ffmpeg_exe
from server.glossary import (
    mask_batch_with_glossary,
    mask_text_with_glossary,
    unmask_batch_with_glossary,
    unmask_text_with_glossary,
)
from server.pokka_bridge import PokkaBridge
from server.settings_store import SettingsStore
from server.subtitles import (
    analyze_subtitle_qa,
    detect_language,
    export_subtitled_video,
    find_replace_cues,
    fix_cue_overlaps,
    format_ass_for_hardsub,
    format_plain_text,
    format_srt,
    format_vtt,
    merge_cues,
    parse_subtitle,
    probe_media,
    shift_cues,
    split_cue,
    words_to_cues,
)
from server.tinytranslate_bridge import get_translate_status, translate_batch, translate_text
from server.translations_store import TranslationStore
from server.url_importer import validate_public_media_url


def _req(base: str, method: str, path: str, body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(
        base + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode("utf-8"))


def test_detect_language():
    assert detect_language("Hello world, this is an English clip.") == "en"
    assert detect_language("سلام دنیا، این یک متن فارسی برای تست است.") == "fa"
    assert detect_language("OpenAI مدل جدید هوش مصنوعی را منتشر کرد.") == "fa"
    assert detect_language("12345 !@#") == "en"


def test_parse_srt_vtt_ass_and_formatters():
    srt_raw = (
        "\ufeff1\r\n"
        "00:00:01,200 --> 00:00:03,500\r\n"
        "<i>Hello</i> world!\r\n"
        "Second line.\r\n\r\n"
        "2\r\n"
        "00:00:04,000 --> 00:00:06,250\r\n"
        "Offline translation works.\r\n"
    )
    cues = parse_subtitle(srt_raw, "sample.srt")
    assert len(cues) == 2
    assert cues[0]["start"] == 1.2 and cues[0]["end"] == 3.5
    assert "<i>Hello</i> world!\nSecond line." == cues[0]["sourceText"]

    vtt_raw = (
        "WEBVTT\n\n"
        "NOTE comment block\n\n"
        "00:01.000 --> 00:03.250 align:middle\n"
        "First VTT cue\n\n"
        "00:00:04.500 --> 00:00:07.000\n"
        "Second VTT cue\n"
    )
    vcues = parse_subtitle(vtt_raw, "sample.vtt")
    assert len(vcues) == 2
    assert vcues[0]["start"] == 1.0 and vcues[0]["end"] == 3.25
    assert vcues[1]["sourceText"] == "Second VTT cue"

    ass_raw = (
        "[Script Info]\nTitle: Test\n\n"
        "[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
        "Dialogue: 0,0:00:02.50,0:00:05.75,Default,,0,0,0,,{\\an8}Line one\\NLine two\n"
    )
    acues = parse_subtitle(ass_raw, "sample.ass")
    assert len(acues) == 1
    assert acues[0]["start"] == 2.5 and acues[0]["end"] == 5.75
    assert acues[0]["sourceText"] == "Line one\nLine two"

    cues[0]["translatedText"] = "سلام دنیا!"
    cues[1]["translatedText"] = "ترجمه آفلاین کار می‌کند."
    out_srt = format_srt(cues, mode="translated")
    assert "00:00:01,200 --> 00:00:03,500" in out_srt
    assert "سلام دنیا!" in out_srt

    out_bi = format_srt(cues, mode="bilingual")
    assert "سلام دنیا!\n<i>Hello</i> world!" in out_bi

    out_vtt = format_vtt(cues, mode="translated")
    assert out_vtt.startswith("WEBVTT")
    assert "00:00:01.200 --> 00:00:03.500" in out_vtt

    plain = format_plain_text(cues, mode="translated")
    assert plain == "سلام دنیا!\nترجمه آفلاین کار می‌کند."

    ass_out = format_ass_for_hardsub(
        cues,
        track="bilingual",
        target_lang="fa",
        style_cfg={"fontSize": "large", "style": "box", "position": "bottom"},
        play_res=(1920, 1080),
    )
    assert "Vazirmatn FD" in ass_out
    assert "\u202Bسلام دنیا!\u202C" in ass_out


def test_words_to_cues_splits_pauses_and_sentences():
    words = [
        {"text": "Hello", "start": 0.0, "end": 0.4},
        {"text": "everyone.", "start": 0.42, "end": 0.9},
        {"text": "This", "start": 1.0, "end": 1.2},
        {"text": "is", "start": 1.22, "end": 1.35},
        {"text": "a", "start": 1.36, "end": 1.45},
        {"text": "test.", "start": 1.46, "end": 1.9},
        {"text": "After", "start": 3.2, "end": 3.6},
        {"text": "pause", "start": 3.62, "end": 4.0},
    ]
    cues = words_to_cues(words, max_chars=40, max_duration_s=5.0, pause_gap_s=0.65)
    assert len(cues) >= 2
    for i in range(len(cues) - 1):
        assert cues[i]["end"] <= cues[i + 1]["start"]


def test_subtitle_pro_ops_shift_merge_split_qa_and_replace():
    cues = [
        {"id": "cue_0001", "index": 1, "start": 1.0, "end": 3.5, "sourceText": "Hello world", "translatedText": "سلام دنیا"},
        {"id": "cue_0002", "index": 2, "start": 3.0, "end": 4.0, "sourceText": "Very long sentence here", "translatedText": "این یک جمله خیلی خیلی طولانی برای تست سرعت خوانش است"},
        {"id": "cue_0003", "index": 3, "start": 5.0, "end": 6.5, "sourceText": "Untranslated cue", "translatedText": ""},
    ]
    qa = analyze_subtitle_qa(cues, max_cps=20.0)
    assert qa["overlapCount"] == 1 and 0 in qa["overlapIndices"]
    assert qa["highCpsCount"] >= 1 and 1 in qa["highCpsIndices"]
    assert qa["untranslatedCount"] == 1 and 2 in qa["untranslatedIndices"]

    fixed, n_fixed = fix_cue_overlaps(cues)
    assert n_fixed == 1
    assert fixed[0]["end"] < fixed[1]["start"]

    shifted = shift_cues(fixed, -2.0)
    assert shifted[0]["start"] == 0.0
    assert shifted[2]["start"] == 3.0

    merged = merge_cues(fixed, 0)
    assert len(merged) == 2

    split = split_cue(merged, 0)
    assert len(split) == 3

    replaced, hits = find_replace_cues(cues, "دنیا", "جهان", field="translated")
    assert hits == 1
    assert "جهان" in replaced[0]["translatedText"]


def test_glossary_masking_boundaries_and_html():
    glossary = [
        {"source": "OpenAI", "target": "OpenAI", "mode": "keep", "caseSensitive": False},
        {"source": "GitHub", "target": "گیت‌هاب", "mode": "replace", "caseSensitive": False},
    ]
    masked, tmap, used = mask_text_with_glossary("OpenAI published code on GitHub today.", glossary, preserve_html=False)
    assert used is True
    assert "<emoji doc-id=" in masked
    assert "OpenAI" not in masked and "GitHub" not in masked
    restored = unmask_text_with_glossary(masked, tmap)
    assert "OpenAI" in restored and "گیت‌هاب" in restored

    batch_masked, maps, batch_used = mask_batch_with_glossary(["Hello OpenAI", "Plain text"], glossary)
    assert batch_used is True
    restored_batch = unmask_batch_with_glossary(batch_masked, maps)
    assert restored_batch == ["Hello OpenAI", "Plain text"]


def test_url_importer_ssrf_blocks_private_and_local_targets():
    assert validate_public_media_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ").startswith("https://")
    for bad in (
        "file:///etc/passwd",
        "http://localhost:7875/api/status",
        "http://127.0.0.1/admin",
        "http://169.254.169.254/latest/meta-data/",
        "http://192.168.1.1/login",
    ):
        with pytest.raises(ValueError):
            validate_public_media_url(bad)


def test_tinytranslate_status_and_validation(tmp_path: Path):
    st = get_translate_status(tmp_path)
    assert st["binary_ready"] is False
    assert st["models_ready"] is False
    assert "core.ttpack" in st["missing_files"]
    assert st["pair_ready"] == {"en->fa": False, "fa->en": False}

    with pytest.raises(ValueError):
        translate_text(tmp_path, "hello", src="de", tgt="fa")


def test_translation_store_settings_and_cleanup(tmp_path: Path):
    store = TranslationStore(tmp_path / "translations")
    sess = store.create(title="تست ذخیره", input_type="media", source_lang="en", target_lang="fa")
    sdir = store.session_dir(sess["id"])
    raw = sdir / "source.mp4"
    raw.write_bytes(b"0" * 4096)
    sess["media"]["storedFile"] = "source.mp4"
    sess["media"]["sizeBytes"] = 4096
    store.save(sess["id"], sess)

    cleaned = store.cleanup_raw_media(sess["id"])
    assert cleaned["session"]["media"]["cleaned"] is True
    assert not raw.exists()

    with pytest.raises(ValueError):
        store.session_dir("../escape")

    ss = SettingsStore(tmp_path, tmp_path / "data")
    ss.add_gemini_keys("AIzaSyTestKey1234567890", label="کلید تست")
    pub = ss.public_view()
    assert len(pub["geminiKeys"]) == 1
    assert "1234567890" not in pub["geminiKeys"][0]["masked"]

    bridge = PokkaBridge(pokka_dir=tmp_path / "missing_pokka", settings_store=ss)
    info = bridge.get_tts_info()
    assert info["status"]["mode"] == "standalone"
    assert len(info["profiles"]) >= 3


def test_dubbing_envelope_timeline_and_video_mux(tmp_path: Path):
    ffmpeg = find_ffmpeg_exe()
    if not ffmpeg:
        pytest.skip("FFmpeg unavailable")

    vid = tmp_path / "clip.mp4"
    subprocess.run(
        [
            ffmpeg, "-y",
            "-f", "lavfi", "-i", "color=c=0x112233:s=320x240:d=3.0",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=3.0",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
            str(vid),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    def fake_synth(text, engine, cfg):
        sr = 24000
        t = np.linspace(0, 0.9, int(sr * 0.9), endpoint=False)
        return (np.sin(2 * np.pi * 280 * t) * 0.35).astype(np.float32), sr, {"engine": engine}

    cues = [
        {"index": 1, "start": 0.2, "end": 1.3, "sourceText": "Hello", "translatedText": "سلام"},
        {"index": 2, "start": 1.6, "end": 2.7, "sourceText": "World", "translatedText": "دنیا"},
    ]
    res = create_dubbed_media(
        media_path=vid,
        cues=cues,
        output_dir=tmp_path / "out",
        synthesizer=fake_synth,
        engine="pokka",
        voice="fa",
        original_gain=0.15,
    )
    assert res["cuesDubbed"] == 2
    assert Path(res["voiceFile"]).is_file()
    assert Path(res["mixedFile"]).is_file()
    assert Path(res["videoFile"]).is_file()
    data, sr = sf.read(res["mixedFile"])
    assert sr == 48000 and len(data) > 48000 * 2


def test_standalone_server_api_and_wav_download(tmp_path: Path):
    srv = create_server("127.0.0.1", 0, root_dir=ROOT_DIR, data_root=tmp_path)
    port = srv.server_address[1]
    th = threading.Thread(target=srv.serve_forever, daemon=True)
    th.start()
    base = f"http://127.0.0.1:{port}"
    try:
        code, st = _req(base, "GET", "/api/status")
        assert code == 200
        assert st["app"] == "offline-subtitle-studio"
        assert "tinytranslate" in st and "tinyasr" in st

        code, sess = _req(base, "POST", "/api/translations", {"title": "کلیپ نمونه", "inputType": "subtitle"})
        assert code == 200
        tid = sess["id"]

        srt = "1\n00:00:00,500 --> 00:00:02,000\nHello offline studio.\n"
        code, imp = _req(base, "POST", f"/api/translations/{tid}/import-subtitle", {"filename": "clip.srt", "content": srt})
        assert code == 200
        assert imp["detectedLang"] == "en"
        assert imp["cuesCount"] == 1

        # Create dummy WAV in outputs and test RFC 5987 safe WAV download header
        out_dir = tmp_path / "translations" / tid / "outputs"
        out_dir.mkdir(parents=True, exist_ok=True)
        tone = (np.sin(2 * np.pi * 220 * np.linspace(0, 0.3, 7200, endpoint=False)) * 0.2).astype(np.float32)
        sf.write(str(out_dir / "dubbed_audio.wav"), tone, 24000)
        with urllib.request.urlopen(f"{base}/tfiles/{tid}/outputs/dubbed_audio.wav?download=1&name=../../bad.exe", timeout=15) as r:
            assert r.status == 200
            assert r.headers.get("Content-Type") == "audio/wav"
            cd = r.headers.get("Content-Disposition") or ""
            assert cd.startswith("attachment;") and ".wav" in cd and ".exe" not in cd
            assert r.read()[:4] == b"RIFF"

        code, reset_res = _req(base, "POST", f"/api/translations/{tid}/reset", {})
        assert code == 200
        assert reset_res["session"]["cues"] == []

        code, deleted = _req(base, "DELETE", f"/api/translations/{tid}")
        assert code == 200 and deleted["deleted"] is True
    finally:
        srv.shutdown()


def test_live_tinytranslate_en_fa_and_glossary():
    st = get_translate_status(ROOT_DIR)
    if not st["models_ready"]:
        pytest.skip("TinyTranslate native binary/models not installed yet")

    res_fa = translate_text(ROOT_DIR, "Hello world, this is an offline translation test.", src="en", tgt="fa")
    assert any("\u0600" <= ch <= "\u06FF" for ch in res_fa["text"])

    res_en = translate_text(ROOT_DIR, "سلام، امروز هوا خیلی خوب است.", src="fa", tgt="en")
    assert any(ch.isascii() and ch.isalpha() for ch in res_en["text"])

    batch = translate_batch(ROOT_DIR, ["Good morning.", "Thank you."], src="en", tgt="fa")
    assert len(batch) == 2 and all(b.strip() for b in batch)

    glossary = [{"source": "OpenAI", "target": "OpenAI", "mode": "keep", "caseSensitive": False}]
    masked, tmap, used = mask_text_with_glossary("OpenAI released a new model today.", glossary)
    assert used
    tr = translate_text(ROOT_DIR, masked, src="en", tgt="fa", is_html=True)
    final = unmask_text_with_glossary(tr["text"], tmap)
    assert "OpenAI" in final


def test_live_ffmpeg_probe_and_hardsub_softsub(tmp_path: Path):
    ffmpeg = find_ffmpeg_exe()
    if not ffmpeg:
        pytest.skip("FFmpeg unavailable")

    vid = tmp_path / "sample.mp4"
    subprocess.run(
        [
            ffmpeg, "-y",
            "-f", "lavfi", "-i", "color=c=0x141820:s=640x360:d=2.0",
            "-f", "lavfi", "-i", "sine=frequency=440:duration=2.0",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
            str(vid),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    meta = probe_media(vid)
    assert meta["kind"] == "video" and meta["width"] == 640

    cues = [{"index": 1, "start": 0.2, "end": 1.8, "sourceText": "Hello", "translatedText": "سلام دنیا"}]
    hard = export_subtitled_video(vid, cues, tmp_path / "out", ROOT_DIR / "assets" / "fonts", mode="hardsub")
    soft = export_subtitled_video(vid, cues, tmp_path / "out", ROOT_DIR / "assets" / "fonts", mode="softsub")
    assert Path(hard["file"]).stat().st_size > 1000
    assert Path(soft["file"]).stat().st_size > 1000
