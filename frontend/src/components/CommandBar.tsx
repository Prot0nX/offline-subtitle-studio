/* Compact Unified Command Strip with Inline Composited-Only SSE Progress */
import {
  ArrowRightLeft,
  BookMarked,
  FileText,
  MonitorPlay,
  Plus,
  Radio,
  Subtitles,
  Trash2,
  X,
} from "lucide-react";
import type {
  InputType,
  LanguageCatalog,
  SettingsTab,
  StudioStatus,
  ToneMode,
  TranslationSession,
} from "@/types";
import { findLangInfo } from "@/lib/persian-qa";

export interface ActiveJobBanner {
  jobId: string;
  stage: string;
  progress: number;
  eta_s?: number | null;
  cancelling?: boolean;
}

interface CommandBarProps {
  session: TranslationSession;
  liveMode: boolean;
  catalog: LanguageCatalog | null;
  status: StudioStatus | null;
  activeJob: ActiveJobBanner | null;
  onChangeInputType: (next: InputType) => void;
  onToggleLiveMode: (active: boolean) => void;
  onChangeSourceLang: (code: string) => void;
  onChangeTargetLang: (code: string) => void;
  onSwapLangs: () => void;
  onPatchSession: (patch: Partial<TranslationSession>) => void;
  onOpenSettings: (tab: SettingsTab) => void;
  onQuickInstallNeeded: () => void;
  onResetAll: () => void;
  onCancelJob: () => void;
}

export function CommandBar({
  session,
  liveMode,
  catalog,
  status,
  activeJob,
  onChangeInputType,
  onToggleLiveMode,
  onChangeSourceLang,
  onChangeTargetLang,
  onSwapLangs,
  onPatchSession,
  onOpenSettings,
  onQuickInstallNeeded,
  onResetAll,
  onCancelJob,
}: CommandBarProps) {
  const itype = session.inputType || "media";
  const srcLang = String(session.sourceLang || "en").toLowerCase();
  const tgtLang = String(session.targetLang || (srcLang === "fa" ? "en" : "fa")).toLowerCase();
  const srcInfo = findLangInfo(srcLang, catalog);
  const tgtInfo = findLangInfo(tgtLang, catalog);

  const langs = catalog?.languages || [
    { code: "fa", faName: "فارسی", enName: "Persian", native: "فارسی", translateInstalled: true, asrSupported: true, asrInstalled: true },
    { code: "en", faName: "انگلیسی", enName: "English", native: "English", translateInstalled: true, asrSupported: true, asrInstalled: true },
  ];
  const installedLangs = langs.filter((l) => l.translateInstalled);
  const otherLangs = langs.filter((l) => !l.translateInstalled);

  const trStatus = status?.tinytranslate;
  const asrStatus = status?.tinyasr;
  const pairKey = `${srcLang}->${tgtLang}`;
  const trReady = Boolean(trStatus?.pair_ready?.[pairKey]);
  const missingTrLangs = [srcLang, tgtLang].filter(
    (c) => !(trStatus?.installed_langs || []).includes(c),
  );
  const asrSupported = Boolean(srcInfo.asrSupported);
  const neededAsrModel = srcInfo.asrInstalledModel || srcInfo.asrModel || "";
  const asrReady = Boolean(
    srcInfo.asrInstalled && neededAsrModel && asrStatus?.model_ready?.[neededAsrModel],
  );
  const needsInstallForAction = !trReady || (itype === "media" && asrSupported && !asrReady);
  const glossaryCount = Number(
    status?.settings?.glossary?.length || status?.glossaryCount || 0,
  );

  const missingParts: string[] = [];
  if (itype === "media" && asrSupported && !asrReady) {
    missingParts.push(`مدل گفتار ${srcInfo.faName} (${neededAsrModel} · ~${srcInfo.asrMb || 32}MB)`);
  }
  if (!trReady) {
    const names = missingTrLangs.map((c) => findLangInfo(c, catalog).faName).join(" و ");
    missingParts.push(`مدل ترجمه ${names || pairKey}`);
  }

  return (
    <section className="z-30 shrink-0 border-b border-line bg-chrome px-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        {/* Input Mode Switcher */}
        <div
          className="inline-flex gap-0.5 rounded-lg border border-line bg-raised p-[3px]"
          role="tablist"
          aria-label="نوع ورودی"
        >
          {(
            [
              { id: "media", label: "ویدیو / صوت", Icon: MonitorPlay },
              { id: "subtitle", label: "فایل زیرنویس", Icon: Subtitles },
              { id: "text", label: "متن خام", Icon: FileText },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = !liveMode && itype === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  onToggleLiveMode(false);
                  onChangeInputType(id);
                }}
                className={`pressable inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1 text-[12.5px] font-semibold ${
                  active
                    ? "bg-accent text-accentink shadow-xs"
                    : "text-ink2 hover:text-ink1"
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={liveMode}
            onClick={() => onToggleLiveMode(true)}
            className={`pressable inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1 text-[12.5px] font-semibold ${
              liveMode
                ? "bg-accent text-accentink shadow-xs"
                : "text-ink2 hover:text-ink1"
            }`}
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            <span>زیرنویس زنده</span>
          </button>
        </div>

        {/* 82-Language Pair Bar */}
        <div className="inline-flex flex-wrap items-center gap-1.5">
          <select
            value={srcLang}
            onChange={(e) => onChangeSourceLang(e.target.value)}
            aria-label="زبان مبدأ"
            className="min-w-[138px] max-w-[190px] rounded-lg border border-linestrong bg-input px-2.5 py-1 text-[12.5px] font-bold text-ink1 focus:border-accent focus:outline-none"
          >
            {installedLangs.length > 0 && (
              <optgroup label={`زبان‌های نصب‌شده (${installedLangs.length})`}>
                {installedLangs.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.faName} ({l.code.toUpperCase()})
                  </option>
                ))}
              </optgroup>
            )}
            {otherLangs.length > 0 && (
              <optgroup label="سایر زبان‌ها (نیاز به نصب)">
                {otherLangs.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.faName} ({l.code.toUpperCase()})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <button
            type="button"
            onClick={onSwapLangs}
            title="جابه‌جایی زبان مبدأ و مقصد"
            aria-label="جابه‌جایی زبان مبدأ و مقصد"
            className="pressable inline-flex h-[30px] w-[30px] items-center justify-center rounded-lg border border-linestrong bg-raised text-ink1 hover:bg-hover"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <select
            value={tgtLang}
            onChange={(e) => onChangeTargetLang(e.target.value)}
            aria-label="زبان مقصد"
            className="min-w-[138px] max-w-[190px] rounded-lg border border-accent/40 bg-accentsoft/60 px-2.5 py-1 text-[12.5px] font-bold text-ink1 focus:border-accent focus:outline-none"
          >
            {installedLangs.length > 0 && (
              <optgroup label={`زبان‌های نصب‌شده (${installedLangs.length})`}>
                {installedLangs.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.faName} ({l.code.toUpperCase()})
                  </option>
                ))}
              </optgroup>
            )}
            {otherLangs.length > 0 && (
              <optgroup label="سایر زبان‌ها (نیاز به نصب)">
                {otherLangs.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.faName} ({l.code.toUpperCase()})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <button
            type="button"
            onClick={() => onOpenSettings("languages")}
            title="مدیریت و دانلود مدل‌های ۸۲ زبان"
            className="pressable inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-ink2 hover:bg-raised hover:text-ink1"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>زبان‌ها</span>
          </button>
        </div>

        {/* Translation Controls + Reset */}
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={Number(session.beam || 4)}
            onChange={(e) => onPatchSession({ beam: Number(e.target.value) || 4 })}
            aria-label="کیفیت ترجمه"
            className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[12px] text-ink1 focus:border-accent focus:outline-none"
          >
            <option value={4}>دقیق (Beam 4)</option>
            <option value={2}>متعادل (Beam 2)</option>
            <option value={1}>سریع (Greedy)</option>
          </select>

          <select
            value={session.tone || "neutral"}
            onChange={(e) => onPatchSession({ tone: e.target.value as ToneMode })}
            aria-label="لحن ترجمه"
            className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[12px] text-ink1 focus:border-accent focus:outline-none"
          >
            <option value="neutral">لحن عادی</option>
            <option value="informal">محاوره‌ای</option>
            <option value="formal">رسمی</option>
          </select>

          {itype === "media" && srcInfo.asrModels && srcInfo.asrModels.length > 1 && (
            <select
              value={session.asrModel || neededAsrModel}
              onChange={(e) => onPatchSession({ asrModel: e.target.value })}
              aria-label="مدل استخراج صوت TinyASR"
              className="rounded-lg border border-linestrong bg-input px-2 py-1 text-[12px] text-ink1 focus:border-accent focus:outline-none"
            >
              {srcInfo.asrModels.map((mk) => (
                <option key={mk} value={mk}>
                  ASR: {mk}
                </option>
              ))}
            </select>
          )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[12px] text-ink2">
            <input
              type="checkbox"
              checked={session.preserveHtml !== false}
              onChange={(e) => onPatchSession({ preserveHtml: e.target.checked })}
            />
            <span>حفظ تگ‌ها</span>
          </label>

          <div className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-ink2">
            <input
              type="checkbox"
              checked={session.useGlossary !== false}
              onChange={(e) => onPatchSession({ useGlossary: e.target.checked })}
              aria-label="فعال‌سازی واژه‌نامه"
            />
            <button
              type="button"
              onClick={() => onOpenSettings("glossary")}
              className="inline-flex items-center gap-1 font-semibold text-ink2 underline decoration-line underline-offset-4 hover:text-accenttext"
            >
              <BookMarked className="h-3.5 w-3.5" aria-hidden="true" />
              <span>واژه‌نامه ({glossaryCount})</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onResetAll}
            title="پاک‌سازی کامل فایل رسانه، خطوط زیرنویس و خروجی‌های این جلسه"
            className="pressable inline-flex items-center gap-1 rounded-lg border border-err/35 bg-errsoft px-2.5 py-1 text-[12px] font-semibold text-err hover:bg-err/20"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>پاک‌سازی</span>
          </button>
        </div>
      </div>

      {/* Missing Models Warning Banner */}
      {status && needsInstallForAction && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/40 bg-warnsoft px-3 py-2 text-[12.5px]">
          <div>
            <strong className="text-ink1">
              برای «{srcInfo.faName} ← {tgtInfo.faName}» نصب مدل لازم است:{" "}
            </strong>
            <span className="text-ink2">{missingParts.join(" + ")}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onQuickInstallNeeded}
              disabled={Boolean(activeJob)}
              className="pressable rounded-md bg-accent px-2.5 py-1 text-[12px] font-bold text-accentink hover:bg-accenthover disabled:opacity-50"
            >
              {itype === "media" && session.media?.storedFile
                ? `نصب مدل‌های ${srcInfo.faName} و شروع استخراج`
                : "نصب خودکار مدل‌های موردنیاز"}
            </button>
            <button
              type="button"
              onClick={() => onOpenSettings("languages")}
              className="pressable rounded-md px-2 py-1 text-[12px] font-semibold text-ink2 hover:bg-raised hover:text-ink1"
            >
              مدیریت زبان‌ها
            </button>
          </div>
        </div>
      )}

      {status && !needsInstallForAction && itype === "media" && !asrSupported && (
        <div className="mt-2 rounded-lg border border-warn/40 bg-warnsoft px-3 py-1.5 text-[12px] text-ink1">
          <strong>زبان «{srcInfo.faName}» در TinyASR مدل گفتار ندارد.</strong>{" "}
          <span className="text-ink2">می‌توانید زیرنویس SRT/VTT یا متن این زبان را آفلاین ترجمه کنید.</span>
        </div>
      )}

      {/* Composited-Only Live SSE Progress Strip */}
      {activeJob && (
        <div className="mt-2 flex flex-col gap-1.5 rounded-lg border border-accent/35 bg-surface px-3 py-2">
          <div className="flex items-center justify-between gap-2 text-[12.5px]">
            <span className="truncate font-semibold text-ink1">
              {activeJob.stage || "در حال پردازش..."}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <span className="mono text-[11.5px] font-bold text-accenttext">
                {activeJob.eta_s && activeJob.eta_s > 0
                  ? `${activeJob.progress}% · ~${activeJob.eta_s}s`
                  : `${activeJob.progress}%`}
              </span>
              <button
                type="button"
                disabled={activeJob.cancelling}
                onClick={onCancelJob}
                className="pressable inline-flex items-center gap-1 rounded-md border border-err/40 bg-errsoft px-2 py-0.5 text-[11.5px] font-bold text-err hover:bg-err/20 disabled:opacity-45"
              >
                <X className="h-3 w-3" aria-hidden="true" />
                <span>لغو</span>
              </button>
            </div>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
            <div
              className="prog-fill-scale h-full w-full rounded-full bg-accent"
              style={{
                transform: `scaleX(${Math.max(0.03, Math.min(1, activeJob.progress / 100))})`,
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
