/* 5-Tab Studio Inspector (Input | Style Studio | Auto-Dubbing | Exports | Batch Queue) */
import { useState } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import {
  Copy,
  Download,
  FileDown,
  Film,
  Layers,
  Link2,
  Mic,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  BatchQueueState,
  DubConfig,
  InspectorTab,
  StudioStatus,
  TranslationSession,
  TtsInfo,
  VideoExportConfig,
} from "@/types";
import { sessionDownloadUrl } from "@/lib/api";
import { fmtMb } from "@/lib/persian-qa";
import { HARDSUB_PRESETS, resolveVideoConfig } from "@/lib/presets";

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  session: TranslationSession;
  status: StudioStatus | null;
  ttsInfo: TtsInfo | null;
  uploadPct: number | null;
  busy: boolean;
  batchState: BatchQueueState;
  onUploadMedia: (file: File) => void;
  onImportSubtitle: (file: File) => void;
  onImportUrl: (url: string, quality: string, grabSubtitles: boolean) => void;
  onExtractAndTranslate: (alsoTranslate: boolean) => void;
  onTranslateAllCues: () => void;
  onCleanupMedia: () => void;
  onUpdateVideoConfig: (patch: Partial<VideoExportConfig>) => void;
  onExportVideo: () => void;
  onUpdateDubConfig: (patch: Partial<DubConfig>) => void;
  onRunDub: () => void;
  onRefreshExports: () => void;
  onCopyAllText: () => void;
  onEnqueueBatchFiles: (files: FileList, opts: { exportVideo: boolean; runDub: boolean }) => void;
  onEnqueueBatchUrls: (urls: string[], opts: { quality: string; exportVideo: boolean; runDub: boolean }) => void;
  onCancelBatch: () => void;
  onClearBatch: () => void;
  onOpenSession: (sessionId: string) => void;
}

export function InspectorPanel({
  activeTab,
  onTabChange,
  session,
  status,
  ttsInfo,
  uploadPct,
  busy,
  batchState,
  onUploadMedia,
  onImportSubtitle,
  onImportUrl,
  onExtractAndTranslate,
  onTranslateAllCues,
  onCleanupMedia,
  onUpdateVideoConfig,
  onExportVideo,
  onUpdateDubConfig,
  onRunDub,
  onRefreshExports,
  onCopyAllText,
  onEnqueueBatchFiles,
  onEnqueueBatchUrls,
  onCancelBatch,
  onClearBatch,
  onOpenSession,
}: InspectorPanelProps) {
  const [urlInput, setUrlInput] = useState("");
  const [urlQuality, setUrlQuality] = useState("720p");
  const [urlGrabSubs, setUrlGrabSubs] = useState(true);
  const [batchUrlsText, setBatchUrlsText] = useState("");
  const [batchExportVideo, setBatchExportVideo] = useState(false);
  const [batchRunDub, setBatchRunDub] = useState(false);

  const itype = session.inputType || "media";
  const media = session.media || {};
  const hasRawMedia = Boolean(media.storedFile);
  const isVideo = hasRawMedia && media.kind === "video";
  const cues = session.cues || [];
  const translatedCount = cues.filter((c) => String(c.translatedText || "").trim()).length;
  const hasAnyTranslation = translatedCount > 0 || Boolean(String(session.translatedText || "").trim());
  const outputs = session.outputs || {};
  const hasFfmpeg = Boolean(status?.ffmpeg);
  const hasYtdlp = Boolean(status?.ytdlp);

  const vcfg = resolveVideoConfig(session.videoExportConfig);
  const tgtLang = String(session.targetLang || "fa").toLowerCase();
  const pokkaAllowed = tgtLang === "fa" || tgtLang === "en";
  const dcfg: DubConfig = {
    engine: !pokkaAllowed || session.dubConfig?.engine === "gemini" ? "gemini" : "pokka",
    voice:
      session.dubConfig?.voice ||
      (!pokkaAllowed || session.dubConfig?.engine === "gemini" ? "Sadaltager" : tgtLang),
    profileId: session.dubConfig?.profileId || "builtin-dub",
    originalGain: session.dubConfig?.originalGain ?? 0.15,
    maxSpeed: session.dubConfig?.maxSpeed ?? 1.35,
  };
  const dubVoices =
    dcfg.engine === "gemini"
      ? ttsInfo?.gemini?.voices || [{ id: "Sadaltager", name: "Sadaltager" }]
      : ttsInfo?.pokka_voices || [
          { id: "fa", name: "فارسی پیش‌فرض (Pokka)" },
          { id: "en", name: "انگلیسی (Pokka)" },
        ];

  const overflowCount = cues.filter((c) => c.dubOverflow).length || outputs.dubMeta?.overflowCues?.length || 0;
  const pendingBatchCount = batchState.items.filter((i) => i.status === "queued" || i.status === "running").length;

  return (
    <Tabs.Root
      value={activeTab}
      onValueChange={(v) => onTabChange(v as InspectorTab)}
      dir="rtl"
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface"
    >
      <Tabs.List
        aria-label="پنل ابزارهای استودیو"
        className="flex shrink-0 items-center gap-1 border-b border-line bg-raised/60 p-1.5"
      >
        {(
          [
            { id: "input", label: "ورودی", Icon: Upload },
            { id: "style", label: "استایل", Icon: Palette },
            { id: "dub", label: "دوبله", Icon: Mic },
            { id: "export", label: "خروجی", Icon: FileDown },
            { id: "batch", label: pendingBatchCount ? `صف (${pendingBatchCount})` : "صف دسته‌ای", Icon: Layers },
          ] as const
        ).map(({ id, label, Icon }) => (
          <Tabs.Trigger
            key={id}
            value={id}
            className="pressable inline-flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-transparent px-1.5 py-1.5 text-[11.5px] font-bold text-ink2 transition-colors hover:text-ink1 data-[state=active]:border-linestrong data-[state=active]:bg-surface data-[state=active]:text-accenttext data-[state=active]:shadow-xs"
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </Tabs.Trigger>
        ))}
      </Tabs.List>

      {/* TAB 1: INPUT */}
      <Tabs.Content value="input" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        {itype === "media" ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-extrabold text-ink1">فایل ویدیو / صوت</span>
              {hasRawMedia && (
                <button
                  type="button"
                  onClick={onCleanupMedia}
                  className="pressable inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] font-semibold text-err hover:bg-errsoft"
                >
                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                  <span>پاک‌سازی فایل خام ({fmtMb(media.sizeBytes)})</span>
                </button>
              )}
            </div>

            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer?.files?.[0];
                if (f) onUploadMedia(f);
              }}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed border-linestrong bg-input px-3 py-3 text-center transition-colors hover:border-accent hover:bg-accentsoft/20"
            >
              <Upload className="h-4 w-4 text-accenttext" aria-hidden="true" />
              <span className="max-w-full truncate text-[12.5px] font-bold text-ink1">
                {hasRawMedia ? media.filename : "انتخاب یا کشیدن فایل رسانه"}
              </span>
              <span className="text-[11px] text-ink3">MP4, MKV, MOV, MP3, WAV, M4A (تا ۴GB)</span>
              <input
                type="file"
                accept="video/*,audio/*,.mkv,.avi,.flv,.m4v,.opus"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onUploadMedia(f);
                  e.target.value = "";
                }}
              />
            </label>

            {uploadPct !== null && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="text-ink2">در حال آپلود استریمی...</span>
                  <span className="mono font-bold text-accenttext">{uploadPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                  <div
                    className="prog-fill-scale h-full w-full rounded-full bg-accent"
                    style={{ transform: `scaleX(${Math.max(0.03, uploadPct / 100)})` }}
                  />
                </div>
              </div>
            )}

            {hasYtdlp && (
              <div className="flex flex-col gap-2 rounded-lg border border-line bg-raised/40 p-2.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    dir="ltr"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://youtube.com/watch?v=..."
                    aria-label="لینک یوتیوب یا ویدیو"
                    className="min-w-0 flex-1 rounded-lg border border-linestrong bg-input px-2.5 py-1.5 text-[12px] text-ink1 focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy || !urlInput.trim()}
                    onClick={() => onImportUrl(urlInput.trim(), urlQuality, urlGrabSubs)}
                    className="pressable inline-flex shrink-0 items-center gap-1 rounded-lg border border-linestrong bg-raised px-2.5 py-1.5 text-[12px] font-bold text-ink1 hover:bg-hover disabled:opacity-45"
                  >
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>دریافت</span>
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink2">
                    <input
                      type="checkbox"
                      checked={urlGrabSubs}
                      onChange={(e) => setUrlGrabSubs(e.target.checked)}
                    />
                    <span>دریافت زیرنویس آماده</span>
                  </label>
                  <select
                    value={urlQuality}
                    onChange={(e) => setUrlQuality(e.target.value)}
                    aria-label="کیفیت دانلود"
                    className="rounded-md border border-linestrong bg-input px-2 py-0.5 text-[11.5px]"
                  >
                    <option value="720p">۷۲۰p (سریع)</option>
                    <option value="1080p">۱۰۸۰p (عالی)</option>
                    <option value="audio">فقط صوت</option>
                  </select>
                </div>
              </div>
            )}

            {media.cleaned && (
              <div className="rounded-lg border border-line bg-raised px-3 py-2 text-[11.5px] text-ink2">
                فایل رسانه خام پاک‌سازی شده است؛ زیرنویس‌ها و خروجی‌ها حفظ شده‌اند.
              </div>
            )}

            <div className="mt-auto flex gap-2 pt-2">
              <button
                type="button"
                disabled={!hasRawMedia || busy}
                onClick={() => onExtractAndTranslate(true)}
                className="pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-[12.5px] font-bold text-accentink hover:bg-accenthover disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>استخراج و ترجمه آفلاین</span>
              </button>
              <button
                type="button"
                disabled={!hasRawMedia || busy}
                onClick={() => onExtractAndTranslate(false)}
                title="فقط استخراج گفتار به متن با TinyASR"
                className="pressable rounded-lg border border-linestrong bg-raised px-2.5 py-2 text-[12px] font-semibold text-ink1 hover:bg-hover disabled:opacity-45"
              >
                فقط ASR
              </button>
            </div>
          </>
        ) : (
          <>
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer?.files?.[0];
                if (f) onImportSubtitle(f);
              }}
              className="flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-dashed border-linestrong bg-input px-4 py-6 text-center transition-colors hover:border-accent hover:bg-accentsoft/20"
            >
              <Upload className="h-5 w-5 text-accenttext" aria-hidden="true" />
              <span className="text-[13px] font-bold text-ink1">
                {session.subtitleMeta?.filename || "فایل زیرنویس را بکشید یا انتخاب کنید"}
              </span>
              <span className="text-[11.5px] text-ink3">پشتیبانی از SRT، VTT و ASS/SSA با تشخیص خودکار زبان</span>
              <input
                type="file"
                accept=".srt,.vtt,.ass,.ssa,text/plain"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportSubtitle(f);
                  e.target.value = "";
                }}
              />
            </label>

            <button
              type="button"
              disabled={!cues.length || busy}
              onClick={onTranslateAllCues}
              className="pressable mt-auto inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2.5 text-[13px] font-bold text-accentink hover:bg-accenthover disabled:opacity-45"
            >
              <span>ترجمه آفلاین تمام خطوط ({cues.length})</span>
            </button>
          </>
        )}
      </Tabs.Content>

      {/* TAB 2: HARDSUB STYLE STUDIO */}
      <Tabs.Content value="style" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <label className="text-[11.5px] font-semibold text-ink2">حالت خروجی ویدیو</label>
            <select
              value={vcfg.mode}
              onChange={(e) =>
                onUpdateVideoConfig({ mode: e.target.value as "hardsub" | "softsub" })
              }
              className="rounded-lg border border-linestrong bg-input px-2.5 py-1.5 text-[12.5px]"
            >
              <option value="hardsub">Hardsub (چسبیده دائمی)</option>
              <option value="softsub">Softsub (ترک بدون رندر)</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[11.5px] font-semibold text-ink2">زبان زیرنویس</label>
            <select
              value={vcfg.track}
              onChange={(e) =>
                onUpdateVideoConfig({ track: e.target.value as "translated" | "bilingual" })
              }
              className="rounded-lg border border-linestrong bg-input px-2.5 py-1.5 text-[12.5px]"
            >
              <option value="translated">فقط ترجمه ({tgtLang.toUpperCase()})</option>
              <option value="bilingual">دوزبانه (ترجمه + مبدأ)</option>
            </select>
          </div>
        </div>

        {vcfg.mode === "hardsub" && (
          <>
            {/* Style Presets Grid */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-semibold text-ink2">پریست‌های آماده Hardsub (پیش‌نمایش زنده ۱:۱)</span>
              <div className="grid grid-cols-2 gap-1.5">
                {HARDSUB_PRESETS.map((p) => {
                  const active = vcfg.preset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onUpdateVideoConfig(p.config)}
                      className={`pressable flex flex-col items-start gap-0.5 rounded-lg border px-2.5 py-2 text-start ${
                        active
                          ? "border-accent bg-accentsoft/70 text-ink1"
                          : "border-line bg-raised/60 text-ink2 hover:border-linestrong hover:text-ink1"
                      }`}
                    >
                      <span className="text-[12px] font-extrabold">{p.name}</span>
                      <span className="line-clamp-1 text-[10.5px] text-ink3">{p.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Position + Weight + Style */}
            <div className="grid grid-cols-3 gap-2">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-ink2">جایگاه</label>
                <select
                  value={vcfg.position}
                  onChange={(e) =>
                    onUpdateVideoConfig({
                      preset: "custom",
                      position: e.target.value as VideoExportConfig["position"],
                    })
                  }
                  className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[12px]"
                >
                  <option value="bottom">پایین</option>
                  <option value="middle">وسط</option>
                  <option value="top">بالا</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-ink2">سبک پس‌زمینه</label>
                <select
                  value={vcfg.style}
                  onChange={(e) =>
                    onUpdateVideoConfig({
                      preset: "custom",
                      style: e.target.value as "box" | "outline",
                    })
                  }
                  className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[12px]"
                >
                  <option value="box">کادر</option>
                  <option value="outline">دورخط</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-semibold text-ink2">وزن فونت</label>
                <select
                  value={vcfg.fontWeight || "bold"}
                  onChange={(e) =>
                    onUpdateVideoConfig({
                      preset: "custom",
                      fontWeight: e.target.value as VideoExportConfig["fontWeight"],
                    })
                  }
                  className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[12px]"
                >
                  <option value="regular">عادی</option>
                  <option value="semibold">نیمه‌ضخیم</option>
                  <option value="bold">ضخیم</option>
                  <option value="extrabold">بسیار ضخیم</option>
                </select>
              </div>
            </div>

            {/* Sliders: Size, MarginV, Box Opacity */}
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1 text-[11.5px] text-ink2">
                <span className="flex justify-between">
                  <span>اندازه فونت</span>
                  <span className="mono text-ink1">{vcfg.fontSizePx}px</span>
                </span>
                <input
                  type="range"
                  min={26}
                  max={82}
                  step={2}
                  value={vcfg.fontSizePx || 48}
                  onChange={(e) => {
                    const px = Number(e.target.value);
                    onUpdateVideoConfig({
                      preset: "custom",
                      fontSizePx: px,
                      fontSize: px <= 40 ? "small" : px >= 58 ? "large" : "medium",
                    });
                  }}
                />
              </label>

              <label className="flex flex-col gap-1 text-[11.5px] text-ink2">
                <span className="flex justify-between">
                  <span>فاصله از لبه</span>
                  <span className="mono text-ink1">{vcfg.marginV ?? 6}%</span>
                </span>
                <input
                  type="range"
                  min={2}
                  max={24}
                  step={1}
                  value={vcfg.marginV ?? 6}
                  onChange={(e) =>
                    onUpdateVideoConfig({ preset: "custom", marginV: Number(e.target.value) })
                  }
                />
              </label>
            </div>

            {/* Color Pickers + Opacity/Outline */}
            <div className="grid grid-cols-3 gap-2">
              <label className="flex items-center justify-between gap-1.5 rounded-lg border border-line bg-raised/60 px-2 py-1.5 text-[11px] text-ink2">
                <span>رنگ متن</span>
                <input
                  type="color"
                  value={vcfg.textColor || "#ffffff"}
                  onChange={(e) =>
                    onUpdateVideoConfig({ preset: "custom", textColor: e.target.value })
                  }
                  className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                />
              </label>
              <label className="flex items-center justify-between gap-1.5 rounded-lg border border-line bg-raised/60 px-2 py-1.5 text-[11px] text-ink2">
                <span>دورخط</span>
                <input
                  type="color"
                  value={vcfg.outlineColor || "#10141a"}
                  onChange={(e) =>
                    onUpdateVideoConfig({ preset: "custom", outlineColor: e.target.value })
                  }
                  className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                />
              </label>
              <label className="flex items-center justify-between gap-1.5 rounded-lg border border-line bg-raised/60 px-2 py-1.5 text-[11px] text-ink2">
                <span>کادر</span>
                <input
                  type="color"
                  value={vcfg.boxColor || "#0c0e12"}
                  onChange={(e) =>
                    onUpdateVideoConfig({ preset: "custom", boxColor: e.target.value })
                  }
                  className="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                />
              </label>
            </div>

            {vcfg.style === "box" ? (
              <label className="flex flex-col gap-1 text-[11.5px] text-ink2">
                <span className="flex justify-between">
                  <span>شفافیت کادر</span>
                  <span className="mono text-ink1">{Math.round((vcfg.boxOpacity ?? 0.78) * 100)}%</span>
                </span>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.05}
                  value={vcfg.boxOpacity ?? 0.78}
                  onChange={(e) =>
                    onUpdateVideoConfig({ preset: "custom", boxOpacity: Number(e.target.value) })
                  }
                />
              </label>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-[11.5px] text-ink2">
                  <span className="flex justify-between">
                    <span>ضخامت دورخط</span>
                    <span className="mono text-ink1">{vcfg.outlineWidth ?? 3}px</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={vcfg.outlineWidth ?? 3}
                    onChange={(e) =>
                      onUpdateVideoConfig({ preset: "custom", outlineWidth: Number(e.target.value) })
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-[11.5px] text-ink2">
                  <span className="flex justify-between">
                    <span>سایه</span>
                    <span className="mono text-ink1">{vcfg.shadowDepth ?? 2}px</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={vcfg.shadowDepth ?? 2}
                    onChange={(e) =>
                      onUpdateVideoConfig({ preset: "custom", shadowDepth: Number(e.target.value) })
                    }
                  />
                </label>
              </div>
            )}
          </>
        )}

        {!hasFfmpeg && (
          <div className="rounded-lg border border-err/40 bg-errsoft px-3 py-2 text-[11.5px] text-err">
            ابزار FFmpeg یافت نشد؛ برای ساخت ویدیوی زیرنویس‌دار لازم است.
          </div>
        )}

        <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
          <button
            type="button"
            disabled={!isVideo || !cues.length || !hasFfmpeg || busy}
            onClick={onExportVideo}
            className="pressable inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-[12.5px] font-bold text-accentink hover:bg-accenthover disabled:opacity-45"
          >
            <Film className="h-3.5 w-3.5" aria-hidden="true" />
            <span>ساخت ویدیوی زیرنویس‌دار</span>
          </button>
          {outputs.video && (() => {
            const vdl = sessionDownloadUrl(outputs.video, session.title, vcfg.mode || "subtitled", ".mp4");
            return (
              <a
                href={vdl.url}
                download={vdl.filename}
                className="pressable inline-flex items-center gap-1 rounded-lg border border-linestrong bg-raised px-2.5 py-2 text-[12px] font-semibold text-ink1 hover:bg-hover"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>MP4 ({outputs.videoMeta?.size_mb || ""} MB)</span>
              </a>
            );
          })()}
        </div>
      </Tabs.Content>

      {/* TAB 3: AUTO-DUBBING */}
      <Tabs.Content value="dub" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        <div className="flex flex-col gap-1">
          <label className="text-[11.5px] font-semibold text-ink2">موتور دوبله و سنتز گفتار</label>
          <select
            value={dcfg.engine}
            onChange={(e) => {
              const eng = e.target.value as "pokka" | "gemini";
              onUpdateDubConfig({
                engine: eng,
                voice: eng === "gemini" ? "Sadaltager" : tgtLang === "en" ? "en" : "fa",
              });
            }}
            className="rounded-lg border border-linestrong bg-input px-2.5 py-2 text-[12.5px]"
          >
            <option value="pokka" disabled={!pokkaAllowed}>
              Pokka آفلاین {pokkaAllowed ? "(پیشنهادی)" : "(فقط فارسی/انگلیسی)"}
            </option>
            <option value="gemini">Gemini آنلاین (چندزبانه)</option>
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11.5px] font-semibold text-ink2">گوینده (Voice)</label>
          <select
            value={dcfg.voice}
            onChange={(e) => onUpdateDubConfig({ voice: e.target.value })}
            className="rounded-lg border border-linestrong bg-input px-2.5 py-2 text-[12.5px]"
          >
            {dubVoices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name || v.id}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="flex flex-col gap-1">
            <label className="text-[11.5px] font-semibold text-ink2">صدای اصلی (Ducking)</label>
            <select
              value={String(dcfg.originalGain)}
              onChange={(e) => onUpdateDubConfig({ originalGain: Number(e.target.value) })}
              className="rounded-lg border border-linestrong bg-input px-2 py-1.5 text-[12px]"
            >
              <option value="0.15">کاهش هوشمند ۱۵٪</option>
              <option value="0.3">صدای محیط ۳۰٪</option>
              <option value="0">بی‌صدا کردن کامل</option>
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label className="text-[11.5px] font-semibold text-ink2">سقف سرعت (atempo)</label>
            <select
              value={String(dcfg.maxSpeed)}
              onChange={(e) => onUpdateDubConfig({ maxSpeed: Number(e.target.value) })}
              className="rounded-lg border border-linestrong bg-input px-2 py-1.5 text-[12px]"
            >
              <option value="1.35">تا ۱.۳۵× (پیشنهادی)</option>
              <option value="1.2">تا ۱.۲۰× (ملایم)</option>
              <option value="1">۱.۰۰× (بدون تغییر)</option>
            </select>
          </div>
        </div>

        {overflowCount > 0 && (
          <div className="rounded-lg border border-warn/40 bg-warnsoft px-3 py-2 text-[11.5px] text-ink1">
            <strong>{overflowCount} خط</strong> طولانی‌تر از بازه زمانی خود هستند و به سقف سرعت ({dcfg.maxSpeed}×) رسیده‌اند؛ می‌توانید متنشان را کوتاه‌تر کرده و تکی بازتولید کنید.
          </div>
        )}

        {outputs.dubAudio && (
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-raised/50 p-2.5">
            <span className="text-[11.5px] font-bold text-ok">
              دوبله آماده است — از دکمه «اصلی | دوبله» زیر ویدیو برای مقایسه فوری A/B استفاده کنید
            </span>
            <audio
              controls
              preload="metadata"
              src={`${outputs.dubAudio}?v=${encodeURIComponent(session.updatedAt || "")}`}
              className="h-8 w-full"
            />
            <div className="flex flex-wrap gap-1.5">
              {outputs.dubVideo && (() => {
                const dl = sessionDownloadUrl(outputs.dubVideo, session.title, "dubbed", ".mp4");
                return (
                  <a href={dl.url} download={dl.filename} className="pressable rounded-md border border-linestrong bg-surface px-2 py-1 text-[11.5px] font-semibold text-ink1 hover:bg-hover">
                    ویدیو دوبله ({outputs.dubMeta?.size_mb || ""} MB)
                  </a>
                );
              })()}
              {(() => {
                const dl = sessionDownloadUrl(outputs.dubAudio, session.title, "dubbed_mix", ".wav");
                return (
                  <a href={dl.url} download={dl.filename} className="pressable rounded-md border border-linestrong bg-surface px-2 py-1 text-[11.5px] font-semibold text-ink1 hover:bg-hover">
                    صوت میکس WAV
                  </a>
                );
              })()}
              {outputs.dubVoice && (() => {
                const dl = sessionDownloadUrl(outputs.dubVoice, session.title, "dubbed_voice", ".wav");
                return (
                  <a href={dl.url} download={dl.filename} className="pressable rounded-md border border-line bg-surface px-2 py-1 text-[11.5px] font-semibold text-ink2 hover:text-ink1">
                    صدای خالص WAV
                  </a>
                );
              })()}
            </div>
          </div>
        )}

        <div className="mt-auto pt-2">
          <button
            type="button"
            disabled={!hasRawMedia || !hasAnyTranslation || !hasFfmpeg || busy}
            onClick={onRunDub}
            className="pressable inline-flex w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2.5 text-[13px] font-bold text-accentink hover:bg-accenthover disabled:opacity-45"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>ساخت دوبلهٔ خودکار کامل</span>
          </button>
        </div>
      </Tabs.Content>

      {/* TAB 4: EXPORTS & DELIVERY */}
      <Tabs.Content value="export" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-extrabold text-ink1">فایل‌های زیرنویس و متن</span>
          {cues.length > 0 && (
            <button
              type="button"
              onClick={onRefreshExports}
              className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-accenttext hover:bg-raised"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              <span>بروزرسانی فایل‌ها</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <ExportLinkChip href={outputs.translatedSrt} filename={`${session.title || "translated"}.srt`} label="SRT ترجمه" primary />
          <ExportLinkChip href={outputs.translatedAss} filename={`${session.title || "styled"}.ass`} label="ASS استایل‌دار" />
          <ExportLinkChip href={outputs.translatedVtt} filename={`${session.title || "translated"}.vtt`} label="WebVTT (.vtt)" />
          <ExportLinkChip href={outputs.bilingualSrt} filename={`${session.title || "bilingual"}.srt`} label="SRT دوزبانه" />
          <ExportLinkChip href={outputs.sourceSrt} filename={`${session.title || "source"}.srt`} label="SRT زبان مبدأ" />
          <ExportLinkChip href={outputs.translatedTxt} filename={`${session.title || "translated"}.txt`} label="متن ساده TXT" />
        </div>

        <button
          type="button"
          disabled={!hasAnyTranslation}
          onClick={onCopyAllText}
          className="pressable inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-linestrong bg-raised px-3 py-2 text-[12.5px] font-semibold text-ink1 hover:bg-hover disabled:opacity-45"
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          <span>کپی کل متن ترجمه‌شده در کلیپ‌بورد</span>
        </button>

        {(outputs.video || outputs.dubVideo || outputs.dubAudio) && (
          <>
            <div className="h-px bg-line" />
            <span className="text-[12.5px] font-extrabold text-ink1">خروجی‌های رسانه‌ای آماده</span>
            <div className="flex flex-col gap-1.5">
              {outputs.video && (() => {
                const dl = sessionDownloadUrl(outputs.video, session.title, vcfg.mode || "subtitled", ".mp4");
                return (
                  <a href={dl.url} download={dl.filename} className="pressable flex items-center justify-between rounded-lg border border-line bg-raised px-3 py-2 text-[12px] font-semibold text-ink1 hover:bg-hover">
                    <span>ویدیوی زیرنویس‌دار ({vcfg.mode})</span>
                    <span className="mono text-accenttext">{outputs.videoMeta?.size_mb || ""} MB</span>
                  </a>
                );
              })()}
              {outputs.dubVideo && (() => {
                const dl = sessionDownloadUrl(outputs.dubVideo, session.title, "dubbed", ".mp4");
                return (
                  <a href={dl.url} download={dl.filename} className="pressable flex items-center justify-between rounded-lg border border-line bg-raised px-3 py-2 text-[12px] font-semibold text-ink1 hover:bg-hover">
                    <span>ویدیوی دوبله‌شده MP4</span>
                    <span className="mono text-accenttext">{outputs.dubMeta?.size_mb || ""} MB</span>
                  </a>
                );
              })()}
            </div>
          </>
        )}
      </Tabs.Content>

      {/* TAB 5: BATCH QUEUE */}
      <Tabs.Content value="batch" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-extrabold text-ink1">صف پردازش دسته‌ای</span>
          <div className="flex items-center gap-1.5">
            {batchState.running && (
              <button
                type="button"
                onClick={onCancelBatch}
                className="pressable inline-flex items-center gap-1 rounded-md border border-err/40 bg-errsoft px-2 py-0.5 text-[11px] font-bold text-err"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                <span>توقف صف</span>
              </button>
            )}
            {batchState.items.length > 0 && !batchState.running && (
              <button
                type="button"
                onClick={onClearBatch}
                className="pressable rounded-md px-2 py-0.5 text-[11px] font-semibold text-ink3 hover:bg-raised hover:text-ink1"
              >
                پاک کردن فهرست
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-ink2">
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={batchExportVideo}
              onChange={(e) => setBatchExportVideo(e.target.checked)}
            />
            <span>ساخت خودکار Hardsub</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={batchRunDub}
              onChange={(e) => setBatchRunDub(e.target.checked)}
            />
            <span>ساخت خودکار دوبله</span>
          </label>
        </div>

        <label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed border-linestrong bg-input px-3 py-3 text-center hover:border-accent hover:bg-accentsoft/20">
          <Plus className="h-4 w-4 text-accenttext" aria-hidden="true" />
          <span className="text-[12px] font-bold text-ink1">انتخاب چند فایل ویدیو، صوت یا زیرنویس</span>
          <span className="text-[10.5px] text-ink3">پردازش پشت‌سرهم در پس‌زمینه بدون قفل شدن ویرایشگر</span>
          <input
            type="file"
            multiple
            accept="video/*,audio/*,.mkv,.srt,.vtt,.ass,.ssa"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onEnqueueBatchFiles(e.target.files, {
                  exportVideo: batchExportVideo,
                  runDub: batchRunDub,
                });
              }
              e.target.value = "";
            }}
          />
        </label>

        {hasYtdlp && (
          <div className="flex flex-col gap-1.5">
            <textarea
              rows={2}
              dir="ltr"
              value={batchUrlsText}
              onChange={(e) => setBatchUrlsText(e.target.value)}
              placeholder="چند لینک یوتیوب (هر لینک در یک خط)..."
              className="rounded-lg border border-linestrong bg-input px-2.5 py-1.5 text-[11.5px] focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              disabled={!batchUrlsText.trim()}
              onClick={() => {
                const urls = batchUrlsText
                  .split(/\r?\n/)
                  .map((u) => u.trim())
                  .filter(Boolean);
                if (urls.length) {
                  onEnqueueBatchUrls(urls, {
                    quality: urlQuality,
                    exportVideo: batchExportVideo,
                    runDub: batchRunDub,
                  });
                  setBatchUrlsText("");
                }
              }}
              className="pressable rounded-lg border border-linestrong bg-raised px-2.5 py-1.5 text-[12px] font-semibold text-ink1 hover:bg-hover disabled:opacity-40"
            >
              افزودن لینک‌ها به صف
            </button>
          </div>
        )}

        {/* Queue Items List */}
        <div className="flex flex-col gap-1.5">
          {!batchState.items.length ? (
            <div className="rounded-lg border border-line bg-raised/30 px-3 py-4 text-center text-[12px] text-ink3">
              صف پردازش خالی است. چند قسمت سریال یا کلیپ را انتخاب کنید تا پشت‌سرهم زیرنویس و ترجمه شوند.
            </div>
          ) : (
            batchState.items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-1 rounded-lg border border-line bg-raised/60 px-2.5 py-2 text-[11.5px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 truncate font-bold text-ink1">{item.label}</span>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      item.status === "done"
                        ? "bg-oksoft text-ok"
                        : item.status === "error" || item.status === "cancelled"
                          ? "bg-errsoft text-err"
                          : item.status === "running"
                            ? "bg-accentsoft text-accenttext"
                            : "bg-surface text-ink3"
                    }`}
                  >
                    {item.status === "done"
                      ? "انجام شد"
                      : item.status === "running"
                        ? `${item.progress}%`
                        : item.status === "error"
                          ? "خطا"
                          : item.status === "cancelled"
                            ? "لغو"
                            : "در صف"}
                  </span>
                </div>
                {item.stage && <span className="truncate text-[10.5px] text-ink3">{item.stage}</span>}
                {item.error && <span className="truncate text-[10.5px] text-err">{item.error}</span>}
                {item.status === "running" && (
                  <div className="h-1 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className="prog-fill-scale h-full w-full rounded-full bg-accent"
                      style={{ transform: `scaleX(${Math.max(0.04, item.progress / 100)})` }}
                    />
                  </div>
                )}
                {item.status === "done" && item.sessionId && (
                  <button
                    type="button"
                    onClick={() => onOpenSession(item.sessionId!)}
                    className="self-end text-[11px] font-bold text-accenttext hover:underline"
                  >
                    باز کردن در ویرایشگر ←
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </Tabs.Content>
    </Tabs.Root>
  );
}

function ExportLinkChip({
  href,
  filename,
  label,
  primary = false,
}: {
  href?: string;
  filename: string;
  label: string;
  primary?: boolean;
}) {
  if (!href) {
    return (
      <span
        aria-disabled="true"
        className="inline-flex cursor-not-allowed items-center justify-center gap-1.5 rounded-lg border border-line bg-raised/40 px-2.5 py-2 text-[12px] font-semibold text-ink3 opacity-45"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <a
      href={href}
      download={filename}
      className={`pressable inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-[12px] font-bold ${
        primary
          ? "border-transparent bg-accent text-accentink hover:bg-accenthover"
          : "border-linestrong bg-raised text-ink1 hover:bg-hover"
      }`}
    >
      <Download className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
