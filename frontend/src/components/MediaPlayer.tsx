/* Pro 16:9 Media Player with 1:1 Hardsub Style Overlay, Speed/Loop Transport & Instant A/B Dub Switcher */
import { useEffect, useRef } from "react";
import {
  FastForward,
  Pause,
  Play,
  Repeat1,
  Rewind,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { Cue, LanguageCatalog, TranslationSession } from "@/types";
import { findLangInfo, fmtClock, fmtMb, langDir } from "@/lib/persian-qa";
import { fontWeightNumber, hexToRgba, resolveVideoConfig } from "@/lib/presets";

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

interface MediaPlayerProps {
  session: TranslationSession;
  catalog: LanguageCatalog | null;
  mediaRef: React.RefObject<HTMLVideoElement | HTMLAudioElement | null>;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  playbackRate: number;
  loopActiveCue: boolean;
  audioMode: "original" | "dub";
  muted: boolean;
  activeCue: Cue | null;
  detectBusy: boolean;
  onTimeUpdate: (t: number) => void;
  onDurationChange: (d: number) => void;
  onPlayStateChange: (playing: boolean) => void;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onCycleRate: () => void;
  onToggleLoop: () => void;
  onChangeAudioMode: (mode: "original" | "dub") => void;
  onToggleMute: () => void;
  onDetectLanguage: () => void;
  onPickDetectedLang: (code: string) => void;
  onUploadFile: (file: File) => void;
}

export function MediaPlayer({
  session,
  catalog,
  mediaRef,
  currentTime,
  duration,
  isPlaying,
  playbackRate,
  loopActiveCue,
  audioMode,
  muted,
  activeCue,
  detectBusy,
  onTimeUpdate,
  onDurationChange,
  onPlayStateChange,
  onTogglePlay,
  onSkip,
  onCycleRate,
  onToggleLoop,
  onChangeAudioMode,
  onToggleMute,
  onDetectLanguage,
  onPickDetectedLang,
  onUploadFile,
}: MediaPlayerProps) {
  const dubAudioRef = useRef<HTMLAudioElement | null>(null);
  const media = session.media || {};
  const hasRawMedia = Boolean(media.storedFile);
  const isVideo = hasRawMedia && media.kind === "video";
  const mediaUrl = hasRawMedia
    ? `/tfiles/${encodeURIComponent(session.id)}/${encodeURIComponent(media.storedFile!)}`
    : "";
  const dubAudioUrl = session.outputs?.dubAudio
    ? `${session.outputs.dubAudio}?v=${encodeURIComponent(session.updatedAt || "")}`
    : "";
  const hasDubMix = Boolean(dubAudioUrl);

  const vcfg = resolveVideoConfig(session.videoExportConfig);
  const srcDir = langDir(session.sourceLang || "en", catalog);
  const tgtDir = langDir(session.targetLang || "fa", catalog);

  // Keep native media playbackRate & mute synced with A/B dub audio track
  useEffect(() => {
    const el = mediaRef.current;
    const dubEl = dubAudioRef.current;
    if (el) {
      el.playbackRate = playbackRate;
      el.muted = muted || (audioMode === "dub" && hasDubMix);
    }
    if (dubEl) {
      dubEl.playbackRate = playbackRate;
      dubEl.muted = muted || audioMode !== "dub";
    }
  }, [playbackRate, muted, audioMode, hasDubMix, mediaRef]);

  // Synchronize secondary dubbed mix track with primary video player play/pause/seek
  useEffect(() => {
    const el = mediaRef.current;
    const dubEl = dubAudioRef.current;
    if (!el || !dubEl || !hasDubMix) return;

    const syncTime = () => {
      if (Math.abs(dubEl.currentTime - el.currentTime) > 0.14) {
        try {
          dubEl.currentTime = el.currentTime;
        } catch {
          // ignore before metadata
        }
      }
    };
    const onPlay = () => {
      syncTime();
      if (audioMode === "dub") dubEl.play().catch(() => {});
    };
    const onPause = () => {
      dubEl.pause();
      syncTime();
    };
    const onSeeked = () => {
      syncTime();
      if (!el.paused && audioMode === "dub") dubEl.play().catch(() => {});
    };

    if (!el.paused && audioMode === "dub") {
      syncTime();
      dubEl.play().catch(() => {});
    } else if (audioMode !== "dub") {
      dubEl.pause();
    }

    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("seeked", onSeeked);
    return () => {
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("seeked", onSeeked);
    };
  }, [audioMode, hasDubMix, mediaRef]);

  const detTop = Array.isArray(media.detectedTop) ? media.detectedTop : [];
  const detCode = media.detectedLang || "";
  const detInfo = detCode ? findLangInfo(detCode, catalog) : null;

  // Compute 1:1 scaled overlay CSS matching server/subtitles.py ASS config
  const primaryText = activeCue
    ? String(activeCue.translatedText || "").trim() || String(activeCue.sourceText || "").trim()
    : "";
  const secondaryText =
    activeCue && vcfg.track === "bilingual" && activeCue.translatedText?.trim() && activeCue.sourceText?.trim()
      ? activeCue.sourceText.trim()
      : "";
  const scaledPx = Math.max(11, Math.min(26, Math.round((vcfg.fontSizePx || 48) * 0.31)));
  const outlinePx = Math.max(0, Math.min(4, Math.round((vcfg.outlineWidth ?? 2) * 0.7)));
  const shadowPx = Math.max(0, Math.min(4, Math.round((vcfg.shadowDepth ?? 0) * 0.8)));
  const outlineColor = vcfg.outlineColor || "#10141a";
  const textShadow =
    vcfg.style === "outline" || outlinePx > 0
      ? [
          `${outlinePx}px 0 0 ${outlineColor}`,
          `-${outlinePx}px 0 0 ${outlineColor}`,
          `0 ${outlinePx}px 0 ${outlineColor}`,
          `0 -${outlinePx}px 0 ${outlineColor}`,
          shadowPx ? `0 ${shadowPx + 1}px ${shadowPx * 2}px rgba(0,0,0,0.9)` : "",
        ]
          .filter(Boolean)
          .join(", ")
      : "none";

  const overlayPosStyle: React.CSSProperties =
    vcfg.position === "top"
      ? { top: `${Math.max(4, vcfg.marginV ?? 6)}%` }
      : vcfg.position === "middle"
        ? { top: "50%", transform: "translateY(-50%)" }
        : { bottom: `${Math.max(6, (vcfg.marginV ?? 6) + 4)}%` };

  const lineBoxStyle: React.CSSProperties = {
    fontSize: `${scaledPx}px`,
    fontWeight: fontWeightNumber(vcfg.fontWeight),
    color: vcfg.textColor || "#ffffff",
    backgroundColor:
      vcfg.style === "box" ? hexToRgba(vcfg.boxColor || "#0c0e12", vcfg.boxOpacity ?? 0.78) : "transparent",
    padding: vcfg.style === "box" ? "3px 10px" : "1px 6px",
    textShadow,
    borderRadius: "6px",
    whiteSpace: "pre-line",
  };

  const secBoxStyle: React.CSSProperties = {
    ...lineBoxStyle,
    fontSize: `${Math.max(10, Math.round(scaledPx * 0.78))}px`,
    fontWeight: 500,
    color: vcfg.secondaryColor || "#dce6f2",
  };

  const totalDur = duration || media.duration || 0;

  return (
    <div className="flex shrink-0 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      {/* 16:9 Stage or Dropzone */}
      <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden border-b border-line bg-black">
        {hasRawMedia ? (
          isVideo ? (
            <video
              ref={mediaRef as React.RefObject<HTMLVideoElement>}
              src={mediaUrl}
              preload="metadata"
              playsInline
              onClick={onTogglePlay}
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onLoadedMetadata={(e) => onDurationChange(e.currentTarget.duration || 0)}
              onPlay={() => onPlayStateChange(true)}
              onPause={() => onPlayStateChange(false)}
              className="h-full w-full cursor-pointer object-contain bg-black"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-input px-4">
              <div className="text-[12.5px] font-bold text-ink2">{media.filename}</div>
              <audio
                ref={mediaRef as React.RefObject<HTMLAudioElement>}
                src={mediaUrl}
                preload="metadata"
                onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => onDurationChange(e.currentTarget.duration || 0)}
                onPlay={() => onPlayStateChange(true)}
                onPause={() => onPlayStateChange(false)}
                className="w-full"
              />
            </div>
          )
        ) : (
          <label
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer?.files?.[0];
              if (f) onUploadFile(f);
            }}
            className="flex h-full w-full cursor-pointer flex-col items-center justify-center gap-2 bg-input/90 px-6 text-center transition-colors hover:bg-accentsoft/20"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-linestrong bg-raised text-accenttext">
              <Upload className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="text-[13px] font-bold text-ink1">
              ویدیو یا صوت را اینجا رها کنید یا انتخاب کنید
            </div>
            <div className="text-[11.5px] text-ink3">
              MP4 · MKV · MOV · MP3 · WAV — تا ۴ گیگابایت استریم مستقیم
            </div>
            <input
              type="file"
              accept="video/*,audio/*,.mkv,.avi,.flv,.m4v,.opus"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadFile(f);
                e.target.value = "";
              }}
            />
          </label>
        )}

        {/* Hidden synced Dubbed Mix <audio> for instant A/B switch */}
        {hasDubMix && (
          <audio ref={dubAudioRef} src={dubAudioUrl} preload="metadata" className="hidden" />
        )}

        {/* Live 1:1 Hardsub Subtitle Overlay */}
        {hasRawMedia && primaryText && (
          <div
            aria-live="off"
            style={overlayPosStyle}
            className="pointer-events-none absolute inset-x-3 flex flex-col items-center gap-1 text-center"
          >
            <div
              dir={activeCue?.translatedText?.trim() ? tgtDir : srcDir}
              style={lineBoxStyle}
              className="max-w-[94%] leading-snug"
            >
              {primaryText}
            </div>
            {secondaryText && (
              <div dir={srcDir} style={secBoxStyle} className="max-w-[94%] leading-snug">
                {secondaryText}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pro Transport Controls */}
      <div className="flex flex-col gap-2 px-3 py-2">
        <div className="mono flex items-center justify-between text-[11px] font-medium text-ink3">
          <span className="text-ink1">{fmtClock(currentTime, true)}</span>
          <span className="flex items-center gap-2">
            {media.width && media.height ? <span>{media.width}×{media.height}</span> : null}
            {media.sizeBytes ? <span>{fmtMb(media.sizeBytes)}</span> : null}
          </span>
          <span>{totalDur ? fmtClock(totalDur, true) : "--:--"}</span>
        </div>

        <div className="flex items-center justify-between gap-2">
          {/* Speed + Loop + Mute */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onCycleRate}
              disabled={!hasRawMedia}
              title={`تغییر سرعت پخش (${PLAYBACK_RATES.join("x, ")}x)`}
              className="pressable mono rounded-md border border-line bg-raised px-2 py-1 text-[11px] font-bold text-ink2 hover:text-ink1 disabled:opacity-40"
            >
              {playbackRate}x
            </button>
            <button
              type="button"
              onClick={onToggleLoop}
              disabled={!hasRawMedia}
              aria-pressed={loopActiveCue}
              title="تکرار خودکار خط فعال (Loop Cue)"
              className={`pressable inline-flex h-7 w-7 items-center justify-center rounded-md border disabled:opacity-40 ${
                loopActiveCue
                  ? "border-accent/40 bg-accentsoft text-accenttext"
                  : "border-line bg-raised text-ink2 hover:text-ink1"
              }`}
            >
              <Repeat1 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              disabled={!hasRawMedia}
              aria-label={muted ? "وصل صدا" : "بی‌صدا"}
              className="pressable inline-flex h-7 w-7 items-center justify-center rounded-md border border-line bg-raised text-ink2 hover:text-ink1 disabled:opacity-40"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5 text-err" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Center Transport */}
          <div className="flex items-center gap-1.5" dir="ltr">
            <button
              type="button"
              onClick={() => onSkip(-5)}
              disabled={!hasRawMedia}
              title="۵ ثانیه عقب (J)"
              aria-label="۵ ثانیه عقب"
              className="pressable inline-flex h-8 w-8 items-center justify-center rounded-full bg-raised text-ink1 hover:bg-hover disabled:opacity-40"
            >
              <Rewind className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!hasRawMedia}
              title="پخش / توقف (Space یا K)"
              aria-label={isPlaying ? "توقف" : "پخش"}
              className="pressable inline-flex h-9 w-9 items-center justify-center rounded-full bg-ink1 text-chrome shadow-popover hover:opacity-90 disabled:opacity-40"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Play className="ms-0.5 h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSkip(5)}
              disabled={!hasRawMedia}
              title="۵ ثانیه جلو (L)"
              aria-label="۵ ثانیه جلو"
              className="pressable inline-flex h-8 w-8 items-center justify-center rounded-full bg-raised text-ink1 hover:bg-hover disabled:opacity-40"
            >
              <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* A/B Original ↔ Dubbed Switcher */}
          <div
            className="inline-flex rounded-md border border-line bg-raised p-[2px]"
            role="group"
            aria-label="انتخاب ترک صدا"
          >
            <button
              type="button"
              onClick={() => onChangeAudioMode("original")}
              className={`rounded px-2 py-0.5 text-[10.5px] font-bold transition-colors ${
                audioMode === "original" || !hasDubMix
                  ? "border border-line bg-surface text-ink1 shadow-xs"
                  : "text-ink2 hover:text-ink1"
              }`}
            >
              اصلی
            </button>
            <button
              type="button"
              disabled={!hasDubMix}
              onClick={() => onChangeAudioMode("dub")}
              title={hasDubMix ? "پخش هم‌زمان صدای دوبله روی ویدیو (A/B)" : "ابتدا دوبلهٔ خودکار را بسازید"}
              className={`rounded px-2 py-0.5 text-[10.5px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                audioMode === "dub" && hasDubMix
                  ? "border border-accent/40 bg-accentsoft text-accenttext shadow-xs"
                  : "text-ink2 hover:text-ink1"
              }`}
            >
              دوبله
            </button>
          </div>
        </div>

        {/* TinyLID Detection Strip */}
        {hasRawMedia && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-line bg-raised/70 px-2.5 py-1.5 text-[11.5px]">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              {detInfo ? (
                <>
                  <span className="text-ink2">زبان گفتار:</span>
                  <strong className="text-ink1">
                    {detInfo.faName} ({detInfo.code.toUpperCase()})
                  </strong>
                  {media.detectedPercent ? (
                    <span className="rounded-full border border-ok/35 bg-oksoft px-1.5 py-0.5 text-[10px] font-bold text-ok">
                      {media.detectedPercent}٪
                    </span>
                  ) : null}
                </>
              ) : (
                <span className="text-ink3">تشخیص هوشمند زبان (TinyLID)</span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {detTop.slice(0, 3).map((item) => (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => onPickDetectedLang(item.code)}
                  className={`rounded-full border px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                    item.code === session.sourceLang
                      ? "border-accent bg-accentsoft text-ink1"
                      : "border-line bg-surface text-ink2 hover:border-accent"
                  }`}
                >
                  {item.faName || item.code}
                </button>
              ))}
              <button
                type="button"
                disabled={detectBusy}
                onClick={onDetectLanguage}
                className="pressable inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-accenttext hover:bg-surface disabled:opacity-45"
              >
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                <span>{detInfo ? "مجدد" : "تشخیص"}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
