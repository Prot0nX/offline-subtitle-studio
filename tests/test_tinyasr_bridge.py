import wave
import numpy as np
from pathlib import Path
from server.tinyasr_bridge import get_asr_status, convert_to_16k_mono_wav, transcribe_audio


def test_status_reports_missing_models_cleanly(tmp_path: Path):
    st = get_asr_status(tmp_path)
    assert st["models_ready"] is False
    assert "fa.tzf" in st["missing_files"]
    assert "silero_vad.onnx" in st["missing_files"]


def test_convert_to_16k_mono_wav_resamples_stereo_48k(tmp_path: Path):
    src = tmp_path / "stereo48.wav"
    sr = 48000
    t = np.linspace(0, 0.5, int(sr * 0.5), endpoint=False)
    sig = (np.sin(2 * np.pi * 440 * t) * 16000).astype(np.int16)
    stereo = np.column_stack([sig, sig])
    with wave.open(str(src), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(stereo.tobytes())
    dst = tmp_path / "mono16.wav"
    dur = convert_to_16k_mono_wav(src, dst)
    assert 0.45 <= dur <= 0.55
    with wave.open(str(dst), "rb") as wf:
        assert wf.getnchannels() == 1
        assert wf.getframerate() == 16000


def test_transcribe_raises_clear_error_when_models_absent(tmp_path: Path):
    dummy = tmp_path / "a.wav"
    dummy.write_bytes(b"")
    try:
        transcribe_audio(tmp_path, dummy, model_key="fa")
        assert False, "Expected FileNotFoundError"
    except FileNotFoundError as exc:
        assert "tinyasr" in str(exc).lower() or "model" in str(exc).lower()
