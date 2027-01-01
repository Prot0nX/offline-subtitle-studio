/* Accessible 4-Tab Settings Drawer — IME-safe Language Search & Persistent Download Progress */
import { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Plus, Search, Trash2, X } from "lucide-react";
import type {
  GlossaryEntry,
  LanguageCatalog,
  SettingsTab,
  StorageInfo,
  StudioStatus,
  SystemSettings,
  TtsInfo,
} from "@/types";
import { apiJson } from "@/lib/api";
import type { ConfirmRequest } from "./ConfirmDialog";

export interface LangInstallProgress {
  jobId: string;
  stage: string;
  progress: number;
}

interface SettingsDrawerProps {
  open: boolean;
  activeTab: SettingsTab;
  status: StudioStatus | null;
  catalog: LanguageCatalog | null;
  ttsInfo: TtsInfo | null;
  langInstallProgress: LangInstallProgress | null;
  onOpenChange: (open: boolean) => void;
  onTabChange: (tab: SettingsTab) => void;
  onStartLangInstall: (
    payload: { langs: string[]; includeTranslate: boolean; includeAsr: boolean; includeLid?: boolean },
    okMsg: string,
  ) => void;
  onCancelLangInstall: () => void;
  onMetaChanged: () => Promise<void>;
  onConfirm: (req: ConfirmRequest) => void;
  onToast: (msg: string, kind?: "ok" | "err" | "info") => void;
}

export function SettingsDrawer({
  open,
  activeTab,
  status,
  catalog,
  ttsInfo,
  langInstallProgress,
  onOpenChange,
  onTabChange,
  onStartLangInstall,
  onCancelLangInstall,
  onMetaChanged,
  onConfirm,
  onToast,
}: SettingsDrawerProps) {
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [threadsVal, setThreadsVal] = useState(4);
  const [pokkaDirVal, setPokkaDirVal] = useState("");
  const [newGemKey, setNewGemKey] = useState("");

  // Language manager filters (controlled React state — zero innerHTML rebuild, IME-safe!)
  const [langQuery, setLangQuery] = useState("");
  const [langFilter, setLangFilter] = useState<"popular" | "installed" | "all">("popular");

  // Glossary form
  const [glSrc, setGlSrc] = useState("");
  const [glTgt, setGlTgt] = useState("");
  const [glMode, setGlMode] = useState<"replace" | "keep">("replace");

  const loadDrawerData = async () => {
    try {
      const [s, stor] = await Promise.all([
        apiJson<SystemSettings>("/api/settings"),
        apiJson<StorageInfo>("/api/system/storage"),
      ]);
      setSettings(s);
      setStorage(stor);
      setThreadsVal(Number(s.threads || 4));
      setPokkaDirVal(s.pokkaDir || "");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در بارگذاری تنظیمات", "err");
    }
  };

  useEffect(() => {
    if (open) void loadDrawerData();
  }, [open, catalog]);

  const allLangs = catalog?.languages || [];
  const installedList = useMemo(
    () => allLangs.filter((l) => l.translateInstalled || l.asrInstalled),
    [allLangs],
  );
  const popularList = useMemo(() => allLangs.filter((l) => l.popular), [allLangs]);

  const visibleLangs = useMemo(() => {
    const q = langQuery.trim().toLowerCase();
    if (q) {
      return allLangs.filter(
        (l) =>
          l.faName.toLowerCase().includes(q) ||
          l.enName.toLowerCase().includes(q) ||
          l.native.toLowerCase().includes(q) ||
          l.code.toLowerCase().includes(q),
      );
    }
    if (langFilter === "installed") return installedList;
    if (langFilter === "popular") return popularList;
    return allLangs;
  }, [allLangs, installedList, popularList, langQuery, langFilter]);

  const persistGlossary = async (nextList: GlossaryEntry[], okMsg: string) => {
    try {
      const res = await apiJson<{ settings: SystemSettings }>("/api/settings", {
        method: "PUT",
        body: { glossary: nextList },
      });
      setSettings(res.settings);
      await onMetaChanged();
      onToast(okMsg, "ok");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در ذخیره واژه‌نامه", "err");
    }
  };

  const gemKeys = ttsInfo?.gemini?.keys || [];
  const installing = Boolean(langInstallProgress);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay-backdrop" />
        <Dialog.Content
          dir="rtl"
          className="drawer-sheet w-[560px] max-w-[96vw] gap-3.5 p-5 focus:outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="m-0 text-[15.5px] font-extrabold text-ink1">
              تنظیمات و سلامت سیستم
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="بستن تنظیمات"
                className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink2 hover:bg-raised hover:text-ink1"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <Dialog.Description className="sr-only">
            تنظیمات پردازش، مدیریت ۸۲ زبان آفلاین، واژه‌نامه اختصاصی و کلیدهای میانبر
          </Dialog.Description>

          {/* Top Segmented Tabs */}
          <div className="flex gap-1 rounded-lg border border-line bg-raised p-1" role="tablist">
            {(
              [
                { id: "system", label: "سلامت و تنظیمات" },
                { id: "languages", label: "زبان‌ها و مدل‌ها" },
                { id: "glossary", label: "واژه‌نامه" },
                { id: "shortcuts", label: "میانبرها" },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                onClick={() => onTabChange(id)}
                className={`pressable flex-1 rounded-md px-2 py-1.5 text-[12px] font-bold ${
                  activeTab === id
                    ? "bg-accent text-accentink"
                    : "text-ink2 hover:text-ink1"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Persistent Background Model Download Strip (survives tab switches!) */}
          {langInstallProgress && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-accent/40 bg-accentsoft/25 p-2.5">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="truncate font-bold text-ink1">{langInstallProgress.stage}</span>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="mono font-bold text-accenttext">
                    {langInstallProgress.progress}%
                  </span>
                  <button
                    type="button"
                    onClick={onCancelLangInstall}
                    className="pressable rounded border border-err/40 bg-errsoft px-2 py-0.5 text-[11px] font-bold text-err"
                  >
                    لغو
                  </button>
                </div>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                <div
                  className="prog-fill-scale h-full w-full rounded-full bg-accent"
                  style={{
                    transform: `scaleX(${Math.max(0.03, langInstallProgress.progress / 100)})`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Tab Panels */}
          <div className="min-h-0 flex-1 overflow-y-auto pe-0.5">
            {activeTab === "system" && (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2">
                  <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">سلامت ابزارها و موتورهای محلی</h3>
                  <SysRow label="FFmpeg (زیرنویس Hardsub/Softsub، Waveform و دوبله)" ok={Boolean(status?.ffmpeg)} okTxt="آماده" warnTxt="یافت نشد" />
                  <SysRow label="yt-dlp (دریافت لینک یوتیوب)" ok={Boolean(status?.ytdlp)} okTxt="آماده" warnTxt="نصب نیست" />
                  <SysRow label="TinyASR (صوت به زیرنویس)" ok={Boolean(status?.tinyasr?.models_ready)} okTxt="آماده" warnTxt="نیاز به نصب" />
                  <SysRow label="TinyTranslate (ترجمه آفلاین)" ok={Boolean(status?.tinytranslate?.models_ready)} okTxt="آماده" warnTxt="نیاز به نصب" />
                  <SysRow label="موتور دوبله (Pokka / Gemini)" ok okTxt={status?.pokka?.available ? "متصل به ریپوی پوکا" : "حالت مستقل فعال"} warnTxt="" />
                </div>

                <div className="h-px bg-line" />

                <div className="flex flex-col gap-2.5">
                  <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">تنظیمات پردازش و اتصال Pokka</h3>
                  <label className="flex flex-col gap-1 text-[12px] text-ink2">
                    <span className="flex justify-between">
                      <span>تعداد هسته‌های CPU برای TinyASR و TinyTranslate</span>
                      <span className="mono text-ink3">حداکثر: {settings?.cpuCount || 4}</span>
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={16}
                      value={threadsVal}
                      onChange={(e) => setThreadsVal(Number(e.target.value) || 4)}
                      className="mono rounded-lg border border-linestrong bg-input px-3 py-1.5 text-[13px] text-ink1 focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-[12px] text-ink2">
                    <span>مسیر مخزن pokka-voice-studio (اختیاری)</span>
                    <input
                      type="text"
                      dir="ltr"
                      value={pokkaDirVal}
                      onChange={(e) => setPokkaDirVal(e.target.value)}
                      placeholder="C:\Users\...\pokka-voice-studio"
                      className="rounded-lg border border-linestrong bg-input px-3 py-1.5 text-[12.5px] text-ink1 focus:border-accent focus:outline-none"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await apiJson<{ settings: SystemSettings }>("/api/settings", {
                          method: "PUT",
                          body: { threads: threadsVal, pokkaDir: pokkaDirVal.trim() },
                        });
                        setSettings(res.settings);
                        await onMetaChanged();
                        onToast("تنظیمات ذخیره و بلافاصله اعمال شد", "ok");
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : "خطا در ذخیره تنظیمات", "err");
                      }
                    }}
                    className="pressable self-start rounded-lg bg-accent px-3.5 py-1.5 text-[12.5px] font-bold text-accentink hover:bg-accenthover"
                  >
                    ذخیره و اعمال تنظیمات
                  </button>
                </div>

                <div className="h-px bg-line" />

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">
                      کلیدهای Gemini API ({gemKeys.length} کلید)
                    </h3>
                    {gemKeys.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await apiJson("/api/tts/gemini/keys/reset", { method: "POST", body: {} });
                          await onMetaChanged();
                          onToast("سلامت کلیدهای Gemini بازنشانی شد", "ok");
                        }}
                        className="pressable rounded px-2 py-0.5 text-[11.5px] font-semibold text-accenttext hover:bg-raised"
                      >
                        ریست سلامت
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={newGemKey}
                      onChange={(e) => setNewGemKey(e.target.value)}
                      placeholder="افزودن کلید Gemini API..."
                      className="mono flex-1 rounded-lg border border-linestrong bg-input px-3 py-1.5 text-[12.5px] text-ink1 focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={!newGemKey.trim()}
                      onClick={async () => {
                        try {
                          await apiJson("/api/tts/gemini/keys", {
                            method: "POST",
                            body: { keys: newGemKey.trim(), persist: true },
                          });
                          setNewGemKey("");
                          await onMetaChanged();
                          onToast("کلید Gemini ذخیره شد", "ok");
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : "خطا", "err");
                        }
                      }}
                      className="pressable rounded-lg bg-accent px-3 py-1.5 text-[12px] font-bold text-accentink disabled:opacity-40"
                    >
                      افزودن
                    </button>
                  </div>
                  {gemKeys.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      {gemKeys.map((k) => (
                        <div key={k.id} className="flex items-center justify-between rounded-lg border border-line bg-raised px-3 py-2 text-[12px]">
                          <div>
                            <strong className="text-ink1">{k.label || k.id}</strong>
                            <span className="mono ms-2 text-ink3">{k.masked || "***"}</span>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiJson(`/api/tts/gemini/keys/${encodeURIComponent(k.id)}`, { method: "DELETE" });
                              await onMetaChanged();
                              onToast("کلید Gemini حذف شد", "ok");
                            }}
                            className="pressable rounded px-2 py-0.5 text-[11.5px] font-semibold text-err hover:bg-errsoft"
                          >
                            حذف
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="m-0 text-[12px] text-ink3">
                      برای دوبله آفلاین با Pokka نیازی به کلید API نیست.
                    </p>
                  )}
                </div>

                <div className="h-px bg-line" />

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">
                      مدیریت فضای دیسک (<span className="mono">{storage?.total_mb ?? 0} MB</span>)
                    </h3>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await apiJson<{ storage: StorageInfo; removedFiles: number; freed_mb: number }>(
                            "/api/system/cleanup-temp",
                            { method: "POST", body: {} },
                          );
                          setStorage(res.storage);
                          onToast(`${res.removedFiles} فایل موقت حذف شد (${res.freed_mb} MB آزاد شد)`, "ok");
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : "خطا", "err");
                        }
                      }}
                      className="pressable rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[12px] font-semibold text-ink1 hover:bg-hover"
                    >
                      پاک‌سازی فایل‌های موقت
                    </button>
                  </div>
                  <div className="flex flex-col gap-1.5 text-[12px]">
                    <div className="flex justify-between rounded-lg border border-line bg-raised px-3 py-2">
                      <span>جلسات ترجمه و ویدیوها</span>
                      <span className="mono text-ink2">
                        {storage?.buckets?.translations?.size_mb ?? 0} MB ({storage?.buckets?.translations?.files ?? 0} فایل)
                      </span>
                    </div>
                    <div className="flex justify-between rounded-lg border border-line bg-raised px-3 py-2">
                      <span>مدل‌های TinyASR</span>
                      <span className="mono text-ink2">{storage?.buckets?.tinyasrModels?.size_mb ?? 0} MB</span>
                    </div>
                    <div className="flex justify-between rounded-lg border border-line bg-raised px-3 py-2">
                      <span>مدل‌های TinyTranslate</span>
                      <span className="mono text-ink2">{storage?.buckets?.tinytranslateModels?.size_mb ?? 0} MB</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === "languages" && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <SysRow
                    label="هسته مشترک TinyTranslate + Silero VAD"
                    ok={Boolean(catalog?.coreReady && catalog?.vadReady)}
                    okTxt="آماده"
                    warnTxt="نصب خودکار با اولین زبان"
                  />
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-[12px]">
                    <span>تشخیص خودکار زبان صوت (TinyLID · 3.8MB)</span>
                    <div className="flex items-center gap-2">
                      <span className={`inline-flex items-center gap-1.5 font-bold ${catalog?.lidReady ? "text-ok" : "text-warn"}`}>
                        <span className={`h-2 w-2 rounded-full ${catalog?.lidReady ? "bg-ok" : "bg-warn"}`} />
                        {catalog?.lidReady ? "آماده" : "نصب‌نشده"}
                      </span>
                      {!catalog?.lidReady && (
                        <button
                          type="button"
                          disabled={installing}
                          onClick={() =>
                            onStartLangInstall(
                              { langs: [], includeTranslate: false, includeAsr: false, includeLid: true },
                              "مدل تشخیص زبان صوت (TinyLID) نصب شد",
                            )
                          }
                          className="pressable rounded-md bg-accent px-2 py-0.5 text-[11.5px] font-bold text-accentink disabled:opacity-45"
                        >
                          نصب TinyLID
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* IME-safe Language Search */}
                <div className="flex flex-col gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 inset-inline-start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink3" aria-hidden="true" />
                    <input
                      type="search"
                      value={langQuery}
                      onChange={(e) => setLangQuery(e.target.value)}
                      placeholder="جستجوی زبان (مثلاً آلمانی، عربی، ترکی، German، de)..."
                      className="w-full rounded-lg border border-linestrong bg-input py-1.5 ps-8 pe-3 text-[12.5px] text-ink1 focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div className="flex gap-1.5">
                    {(
                      [
                        { id: "popular", label: `پرکاربرد (${popularList.length})` },
                        { id: "installed", label: `نصب‌شده (${installedList.length})` },
                        { id: "all", label: `همه (${allLangs.length})` },
                      ] as const
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setLangQuery("");
                          setLangFilter(id);
                        }}
                        className={`pressable rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${
                          !langQuery.trim() && langFilter === id
                            ? "border-accent bg-accent text-accentink"
                            : "border-line bg-raised text-ink2 hover:text-ink1"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-2">
                  {visibleLangs.map((l) => {
                    const fullyReady = l.translateInstalled && (!l.asrSupported || l.asrInstalled);
                    const anyInstalled = l.translateInstalled || l.asrInstalled;
                    return (
                      <div
                        key={l.code}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                          fullyReady ? "border-ok/35 bg-raised/70" : "border-line bg-raised/50"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-bold text-ink1">
                            <span>{l.faName}</span>
                            <span className="text-[11.5px] font-normal text-ink3">
                              {l.native !== l.faName ? l.native : l.enName}
                            </span>
                            <span className="mono rounded-full border border-linestrong bg-surface px-1.5 py-0 text-[10px] text-ink2">
                              {l.code}
                            </span>
                            {l.rtl && (
                              <span className="mono rounded-full border border-linestrong bg-surface px-1.5 py-0 text-[10px] text-ink2">
                                RTL
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[10.5px]">
                            <span
                              className={`rounded-full border px-2 py-0.5 font-semibold ${
                                l.translateInstalled
                                  ? "border-ok/35 bg-oksoft text-ok"
                                  : "border-line bg-surface text-ink3"
                              }`}
                            >
                              {l.translateInstalled
                                ? `ترجمه آماده (${l.translateDiskMb} MB)`
                                : `ترجمه ~${l.translateMb} MB`}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 font-semibold ${
                                l.asrInstalled
                                  ? "border-ok/35 bg-oksoft text-ok"
                                  : "border-line bg-surface text-ink3"
                              }`}
                            >
                              {!l.asrSupported
                                ? "فقط ترجمه متن/زیرنویس"
                                : l.asrInstalled
                                  ? `ASR: ${l.asrInstalledModel} (${l.asrDiskMb} MB)`
                                  : `ASR: ${l.asrModel} (~${l.asrMb} MB)`}
                            </span>
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                          {!l.translateInstalled && l.asrSupported && !l.asrInstalled && (
                            <>
                              <button
                                type="button"
                                disabled={installing}
                                onClick={() =>
                                  onStartLangInstall(
                                    { langs: [l.code], includeTranslate: true, includeAsr: true },
                                    `مدل‌های کامل «${l.faName}» نصب شدند`,
                                  )
                                }
                                className="pressable rounded-md bg-accent px-2.5 py-1 text-[11.5px] font-bold text-accentink disabled:opacity-45"
                              >
                                نصب کامل
                              </button>
                              <button
                                type="button"
                                disabled={installing}
                                onClick={() =>
                                  onStartLangInstall(
                                    { langs: [l.code], includeTranslate: true, includeAsr: false },
                                    `مدل ترجمه «${l.faName}» نصب شد`,
                                  )
                                }
                                className="pressable rounded-md px-2 py-1 text-[11.5px] font-semibold text-ink2 hover:bg-surface hover:text-ink1 disabled:opacity-45"
                              >
                                فقط ترجمه
                              </button>
                            </>
                          )}
                          {!l.translateInstalled && (!l.asrSupported || l.asrInstalled) && (
                            <button
                              type="button"
                              disabled={installing}
                              onClick={() =>
                                onStartLangInstall(
                                  { langs: [l.code], includeTranslate: true, includeAsr: false },
                                  `مدل ترجمه «${l.faName}» نصب شد`,
                                )
                              }
                              className="pressable rounded-md bg-accent px-2.5 py-1 text-[11.5px] font-bold text-accentink disabled:opacity-45"
                            >
                              + ترجمه
                            </button>
                          )}
                          {l.translateInstalled && l.asrSupported && !l.asrInstalled && (
                            <button
                              type="button"
                              disabled={installing}
                              onClick={() =>
                                onStartLangInstall(
                                  { langs: [l.code], includeTranslate: false, includeAsr: true },
                                  `مدل گفتار «${l.faName}» نصب شد`,
                                )
                              }
                              className="pressable rounded-md border border-linestrong bg-surface px-2 py-1 text-[11.5px] font-semibold text-ink1 disabled:opacity-45"
                            >
                              + گفتار ASR
                            </button>
                          )}
                          {anyInstalled && (
                            <button
                              type="button"
                              disabled={installing}
                              onClick={() => {
                                const shared =
                                  l.asrInstalledModel && (l.asrSharedWith || []).length > 1
                                    ? `\nتوجه: مدل گفتار ${l.asrInstalledModel} بین زبان‌های (${l.asrSharedWith?.join(", ")}) مشترک است و حذف خواهد شد.`
                                    : "";
                                onConfirm({
                                  title: `حذف مدل‌های «${l.faName}»`,
                                  description: `آیا از حذف فایل‌های مدل «${l.faName}» برای آزادسازی فضا مطمئن هستید؟${shared}`,
                                  confirmLabel: "حذف مدل",
                                  destructive: true,
                                  onConfirm: async () => {
                                    const res = await apiJson<{ freed_mb: number }>(
                                      `/api/languages/${encodeURIComponent(l.code)}?kind=all`,
                                      { method: "DELETE" },
                                    );
                                    await onMetaChanged();
                                    onToast(`مدل‌های «${l.faName}» حذف شدند (${res.freed_mb} MB آزاد شد)`, "ok");
                                  },
                                });
                              }}
                              className="pressable rounded-md px-2 py-1 text-[11.5px] font-semibold text-err hover:bg-errsoft disabled:opacity-45"
                            >
                              حذف
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {activeTab === "glossary" && (
              <div className="flex flex-col gap-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">واژه‌نامه اختصاصی و قفل نام برندها</h3>
                    <p className="mt-0.5 text-[12px] text-ink2">
                      عبارات این فهرست با توکن بومی TinyTranslate محافظت می‌شوند تا اشتباه ترجمه نشوند.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const presets = settings?.glossaryPresets || [];
                      void persistGlossary([...(settings?.glossary || []), ...presets], "بسته پیش‌فرض تک به واژه‌نامه اضافه شد");
                    }}
                    className="pressable shrink-0 rounded-lg border border-linestrong bg-raised px-2.5 py-1 text-[11.5px] font-semibold text-ink1 hover:bg-hover"
                  >
                    افزودن بسته پیش‌فرض تک
                  </button>
                </div>

                <div className="flex flex-col gap-2 rounded-xl border border-line bg-raised/50 p-3">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={glSrc}
                      onChange={(e) => setGlSrc(e.target.value)}
                      placeholder="عبارت مبدأ (مثلاً OpenAI)"
                      className="rounded-lg border border-linestrong bg-input px-2.5 py-1.5 text-[12.5px]"
                    />
                    <input
                      type="text"
                      disabled={glMode === "keep"}
                      value={glMode === "keep" ? "" : glTgt}
                      onChange={(e) => setGlTgt(e.target.value)}
                      placeholder="معادل قفل‌شده (مثلاً اپن‌ای‌آی)"
                      className="rounded-lg border border-linestrong bg-input px-2.5 py-1.5 text-[12.5px] disabled:opacity-45"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <select
                      value={glMode}
                      onChange={(e) => setGlMode(e.target.value as "replace" | "keep")}
                      className="rounded-lg border border-linestrong bg-input px-2.5 py-1 text-[12px]"
                    >
                      <option value="replace">جایگزین با معادل دلخواه</option>
                      <option value="keep">حفظ عین عبارت بدون ترجمه</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        const s = glSrc.trim();
                        const t = glMode === "keep" ? s : glTgt.trim();
                        if (!s || (glMode === "replace" && !t)) {
                          onToast("عبارت مبدأ و معادل آن را وارد کنید", "err");
                          return;
                        }
                        setGlSrc("");
                        setGlTgt("");
                        void persistGlossary(
                          [...(settings?.glossary || []), { source: s, target: t, mode: glMode, caseSensitive: false }],
                          "به واژه‌نامه اضافه شد",
                        );
                      }}
                      className="pressable inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-[12px] font-bold text-accentink"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>افزودن</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  {!(settings?.glossary || []).length ? (
                    <div className="py-4 text-center text-[12px] text-ink3">هنوز عبارتی در واژه‌نامه ثبت نشده است.</div>
                  ) : (
                    (settings?.glossary || []).map((g, idx) => (
                      <div key={`${g.source}-${idx}`} className="flex items-center justify-between rounded-lg border border-line bg-raised px-3 py-2">
                        <div>
                          <div className="text-[12.5px] font-bold text-ink1">
                            {g.source} <span className="text-ink3">←</span>{" "}
                            <span className="text-accenttext">{g.mode === "keep" ? g.source : g.target}</span>
                          </div>
                          <div className="text-[11px] text-ink3">{g.mode === "keep" ? "حفظ عین واژه" : "معادل ثابت"}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            void persistGlossary(
                              (settings?.glossary || []).filter((_, i) => i !== idx),
                              "از واژه‌نامه حذف شد",
                            )
                          }
                          aria-label="حذف از واژه‌نامه"
                          className="pressable rounded p-1 text-err hover:bg-errsoft"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeTab === "shortcuts" && (
              <div className="flex flex-col gap-2">
                <h3 className="m-0 text-[13.5px] font-extrabold text-ink1">کلیدهای میانبر استودیو (NLE)</h3>
                {[
                  ["Space / K", "پخش یا توقف پخش‌کننده ویدیو و صوت"],
                  ["J / L", "پرش ۵ ثانیه عقب یا ۵ ثانیه جلو"],
                  ["[  /  ]", "ثبت زمان شروع (Set In) و پایان (Set Out) خط فعال روی پلی‌هد"],
                  ["Alt + Enter", "درون کادر ترجمه: پرش به خط بعدی و پخش همان لحظه"],
                  ["Alt + ↑ / ↓", "درون کادر ویرایش: جابه‌جایی سریع بین خطوط زیرنویس"],
                  ["Ctrl + Shift + S", "درون کادر ترجمه: تقسیم خط دقیقاً در موقعیت مکان‌نما"],
                  ["Ctrl + S", "ذخیره فوری جلسه فعال"],
                  ["Ctrl + Z / Ctrl + Shift + Z", "بازگشت (Undo) و تکرار (Redo)"],
                  ["Ctrl + F", "پرش سریع به کادر جستجوی زیرنویس"],
                  ["Esc", "بستن کشوها و دیالوگ‌ها با بازگشت فوکوس"],
                ].map(([keys, desc]) => (
                  <div key={keys} className="flex items-center justify-between gap-3 rounded-lg border border-line bg-raised px-3 py-2 text-[12px]">
                    <span className="text-ink2">{desc}</span>
                    <kbd className="mono shrink-0 rounded-md border border-linestrong bg-surface px-2 py-0.5 text-[11px] font-bold text-ink1">
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SysRow({ label, ok, okTxt, warnTxt }: { label: string; ok: boolean; okTxt: string; warnTxt: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-raised px-3 py-2 text-[12px]">
      <span className="text-ink1">{label}</span>
      <span className={`inline-flex shrink-0 items-center gap-1.5 font-bold ${ok ? "text-ok" : "text-warn"}`}>
        <span className={`h-2 w-2 rounded-full ${ok ? "bg-ok" : "bg-warn"}`} />
        <span>{ok ? okTxt : warnTxt}</span>
      </span>
    </div>
  );
}
