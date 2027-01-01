/* Offline Subtitle Studio 2.0 — Tak Pulse Editorial Studio Root App */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BatchQueueState,
  Cue,
  DubConfig,
  InputType,
  InspectorTab,
  LanguageCatalog,
  SettingsTab,
  StudioStatus,
  TranslationSession,
  TtsInfo,
  VideoExportConfig,
  WaveformData,
} from "@/types";
import { apiJson, subscribeJob, uploadBinaryWithProgress } from "@/lib/api";
import { HistoryStack } from "@/lib/history";
import { findLangInfo, langLabel, reindexCues } from "@/lib/persian-qa";
import { resolveVideoConfig } from "@/lib/presets";
import { TopBar } from "@/components/TopBar";
import { CommandBar, type ActiveJobBanner } from "@/components/CommandBar";
import { MediaPlayer } from "@/components/MediaPlayer";
import { InspectorPanel } from "@/components/InspectorPanel";
import { CueEditor } from "@/components/CueEditor";
import { WaveformTimeline } from "@/components/WaveformTimeline";
import { TextModeWorkspace } from "@/components/TextModeWorkspace";
import { LiveCaptionsWorkspace } from "@/components/LiveCaptionsWorkspace";
import { ArchiveDrawer } from "@/components/ArchiveDrawer";
import { SettingsDrawer, type LangInstallProgress } from "@/components/SettingsDrawer";
import { ConfirmDialog, type ConfirmRequest } from "@/components/ConfirmDialog";
import { ToastHost, type ToastItem } from "@/components/ToastHost";

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function App() {
  const [session, setSession] = useState<TranslationSession | null>(null);
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [catalog, setCatalog] = useState<LanguageCatalog | null>(null);
  const [ttsInfo, setTtsInfo] = useState<TtsInfo | null>(null);
  const [saveState, setSaveState] = useState("ذخیره شد");
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem("oss_theme");
    return saved === "light" ? "light" : "dark";
  });

  // Drawers & Modals (mutually exclusive drawer state!)
  const [liveMode, setLiveMode] = useState(false);
  const [openDrawer, setOpenDrawer] = useState<null | "archive" | "settings">(null);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("system");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("input");
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Jobs & Upload & Persistent Model Downloads
  const [activeJob, setActiveJob] = useState<ActiveJobBanner | null>(null);
  const [langInstallProgress, setLangInstallProgress] = useState<LangInstallProgress | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [retranslatingIdx, setRetranslatingIdx] = useState<number | null>(null);
  const [dubbingCueIdx, setDubbingCueIdx] = useState<number | null>(null);
  const [batchState, setBatchState] = useState<BatchQueueState>({ running: false, items: [] });

  // Media Player & Waveform Timeline State
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const cuePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopActiveCue, setLoopActiveCue] = useState(false);
  const [audioMode, setAudioMode] = useState<"original" | "dub">("original");
  const [muted, setMuted] = useState(false);
  const [selectedCueIndex, setSelectedCueIndex] = useState<number | null>(null);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);
  const [waveform, setWaveform] = useState<WaveformData | null>(null);
  const [loadingWaveform, setLoadingWaveform] = useState(false);

  // Refs for stable autosave & Undo/Redo
  const historyRef = useRef(new HistoryStack<TranslationSession>(40));
  const [undoVersion, setUndoVersion] = useState(0);
  const saveTimerRef = useRef<number | null>(null);
  const sessionRef = useRef<TranslationSession | null>(null);
  const toastIdRef = useRef(1);
  sessionRef.current = session;

  // Apply theme attribute
  useEffect(() => {
    if (theme === "light") document.documentElement.setAttribute("data-theme", "light");
    else document.documentElement.removeAttribute("data-theme");
    localStorage.setItem("oss_theme", theme);
  }, [theme]);

  const toast = useCallback(
    (
      message: string,
      kind: "ok" | "err" | "info" = "info",
      action?: { label: string; onClick: () => void },
    ) => {
      const id = toastIdRef.current++;
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, message, kind, actionLabel: action?.label, onAction: action?.onClick },
      ]);
    },
    [],
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshMeta = useCallback(async () => {
    const [st, cat, tts] = await Promise.all([
      apiJson<StudioStatus>("/api/status"),
      apiJson<LanguageCatalog>("/api/languages"),
      apiJson<TtsInfo>("/api/tts/info"),
    ]);
    setStatus(st);
    setCatalog(cat);
    setTtsInfo(tts);
  }, []);

  const saveSessionNow = useCallback(async (override?: TranslationSession) => {
    const target = override || sessionRef.current;
    if (!target) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSaveState("در حال ذخیره...");
    try {
      const saved = await apiJson<TranslationSession>(
        `/api/translations/${encodeURIComponent(target.id)}`,
        { method: "PUT", body: target },
      );
      setSession((prev) => (prev && prev.id === saved.id ? { ...prev, updatedAt: saved.updatedAt } : prev));
      setSaveState("ذخیره شد");
    } catch {
      setSaveState("خطای ذخیره");
    }
  }, []);

  const scheduleSave = useCallback(
    (nextSession: TranslationSession) => {
      sessionRef.current = nextSession;
      setSaveState("تغییر ذخیره نشده...");
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void saveSessionNow(sessionRef.current || undefined);
      }, 600);
    },
    [saveSessionNow],
  );

  const pushUndo = useCallback(() => {
    if (!sessionRef.current) return;
    historyRef.current.push(sessionRef.current);
    setUndoVersion((v) => v + 1);
  }, []);

  const performUndo = useCallback(() => {
    if (!sessionRef.current || !historyRef.current.canUndo()) return;
    const prev = historyRef.current.undo(sessionRef.current);
    if (!prev) return;
    setSession(prev);
    setUndoVersion((v) => v + 1);
    scheduleSave(prev);
    toast("بازگشت (Undo) انجام شد", "info");
  }, [scheduleSave, toast]);

  const performRedo = useCallback(() => {
    if (!sessionRef.current || !historyRef.current.canRedo()) return;
    const next = historyRef.current.redo(sessionRef.current);
    if (!next) return;
    setSession(next);
    setUndoVersion((v) => v + 1);
    scheduleSave(next);
    toast("تکرار (Redo) انجام شد", "info");
  }, [scheduleSave, toast]);

  const patchSession = useCallback(
    (patch: Partial<TranslationSession>, opts?: { commitUndo?: boolean }) => {
      setSession((prev) => {
        if (!prev) return prev;
        if (opts?.commitUndo) {
          historyRef.current.push(prev);
          setUndoVersion((v) => v + 1);
        }
        const next = { ...prev, ...patch };
        scheduleSave(next);
        return next;
      });
    },
    [scheduleSave],
  );

  const mutateCues = useCallback(
    (updater: (prev: Cue[]) => Cue[], opts?: { commitUndo?: boolean }) => {
      setSession((prev) => {
        if (!prev) return prev;
        if (opts?.commitUndo) {
          historyRef.current.push(prev);
          setUndoVersion((v) => v + 1);
        }
        const updatedCues = reindexCues(updater(prev.cues || []));
        const translatedText = updatedCues
          .map((c) => String(c.translatedText || "").trim())
          .filter(Boolean)
          .join("\n");
        const next: TranslationSession = { ...prev, cues: updatedCues, translatedText };
        scheduleSave(next);
        return next;
      });
    },
    [scheduleSave],
  );

  const openSessionById = useCallback(async (id: string) => {
    const loaded = await apiJson<TranslationSession>(
      `/api/translations/${encodeURIComponent(id)}`,
    );
    historyRef.current.clear();
    setUndoVersion((v) => v + 1);
    setSession(loaded);
    setCurrentTime(0);
    setDuration(loaded.media?.duration || 0);
    setIsPlaying(false);
    setSelectedCueIndex(null);
    setAudioMode("original");
    setWaveform(null);
    setSaveState("ذخیره شد");
  }, []);

  const createAndOpenSession = useCallback(async (inputType: InputType = "media") => {
    const created = await apiJson<TranslationSession>("/api/translations", {
      method: "POST",
      body: { inputType, sourceLang: "en", targetLang: "fa" },
    });
    historyRef.current.clear();
    setUndoVersion((v) => v + 1);
    setSession(created);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    setSelectedCueIndex(null);
    setAudioMode("original");
    setWaveform(null);
    setSaveState("ذخیره شد");
    return created;
  }, []);

  // Fetch cached FFmpeg waveform peaks when active session media changes
  const sessionId = session?.id;
  const mediaStoredFile = session?.media?.storedFile;
  useEffect(() => {
    if (!sessionId || !mediaStoredFile) {
      setWaveform(null);
      return;
    }
    let cancelled = false;
    setLoadingWaveform(true);
    apiJson<WaveformData>(`/api/translations/${encodeURIComponent(sessionId)}/waveform?buckets=1600`)
      .then((wf) => {
        if (!cancelled) {
          setWaveform(wf);
          if (wf.duration && wf.duration > 0) {
            setDuration((d) => d || wf.duration);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setWaveform(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingWaveform(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, mediaStoredFile]);

  // Initial Bootstrap + Batch Queue status fetch
  useEffect(() => {
    let alive = true;
    async function boot() {
      try {
        await refreshMeta();
        const [{ sessions }, batch] = await Promise.all([
          apiJson<{ sessions: { id: string }[] }>("/api/translations"),
          apiJson<BatchQueueState>("/api/batch").catch(() => ({ running: false, items: [] })),
        ]);
        if (!alive) return;
        setBatchState(batch);
        if (sessions.length > 0) await openSessionById(sessions[0].id);
        else await createAndOpenSession("media");
      } catch (err) {
        if (alive) toast(`خطا در اتصال به سرور محلی: ${(err as Error).message}`, "err");
      }
    }
    void boot();
    return () => {
      alive = false;
    };
  }, [refreshMeta, openSessionById, createAndOpenSession, toast]);

  // Poll batch queue smoothly while batch is running
  useEffect(() => {
    if (!batchState.running) return;
    const id = window.setInterval(async () => {
      try {
        const next = await apiJson<BatchQueueState>("/api/batch");
        setBatchState(next);
        if (!next.running) {
          const doneCnt = next.items.filter((i) => i.status === "done").length;
          toast(`پردازش صف دسته‌ای به پایان رسید (${doneCnt} مورد آماده)`, "ok");
        }
      } catch {
        // ignore transient poll error
      }
    }, 1200);
    return () => window.clearInterval(id);
  }, [batchState.running, toast]);

  // Active cue matching currentTime
  const activeCueIndex = useMemo(() => {
    const cues = session?.cues || [];
    for (let i = 0; i < cues.length; i += 1) {
      if (currentTime >= cues[i].start && currentTime <= cues[i].end) return i;
    }
    return -1;
  }, [session?.cues, currentTime]);

  const activeCue = useMemo(() => {
    const cues = session?.cues || [];
    if (activeCueIndex >= 0 && cues[activeCueIndex]) return cues[activeCueIndex];
    if (selectedCueIndex !== null && cues[selectedCueIndex]) return cues[selectedCueIndex];
    return null;
  }, [session?.cues, activeCueIndex, selectedCueIndex]);

  // Tracked background job runner (SSE)
  const runTrackedJob = useCallback(
    async <T,>(
      jobFactory: () => Promise<{ jobId: string }>,
      onDone?: (res: T) => void | Promise<void>,
    ) => {
      setActiveJob({ jobId: "", stage: "در حال آماده‌سازی...", progress: 3 });
      try {
        await saveSessionNow();
        const { jobId } = await jobFactory();
        setActiveJob({ jobId, stage: "در حال اجرا...", progress: 5 });
        const result = await subscribeJob<T>(jobId, (u) => {
          setActiveJob((prev) => ({
            jobId,
            stage: u.stage || prev?.stage || "",
            progress: Number(u.progress || 0),
            eta_s: u.eta_s,
            cancelling: prev?.cancelling,
          }));
        });
        if (onDone) await onDone(result);
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطای اجرا", "err");
      } finally {
        setActiveJob(null);
      }
    },
    [saveSessionNow, toast],
  );

  // Persistent Language Pack Install (lives at App level so tab/drawer switch never drops progress)
  const startLangInstall = useCallback(
    async (
      payload: { langs: string[]; includeTranslate: boolean; includeAsr: boolean; includeLid?: boolean },
      okMsg: string,
    ) => {
      if (langInstallProgress) return;
      setLangInstallProgress({ jobId: "", stage: "در حال شروع دانلود...", progress: 3 });
      try {
        const { jobId } = await apiJson<{ jobId: string }>("/api/languages/install", {
          method: "POST",
          body: payload,
        });
        setLangInstallProgress({ jobId, stage: "در حال دریافت مدل‌ها...", progress: 5 });
        await subscribeJob(jobId, (u) => {
          setLangInstallProgress({
            jobId,
            stage: u.stage || "",
            progress: Number(u.progress || 0),
          });
        });
        await refreshMeta();
        toast(okMsg, "ok");
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در نصب مدل", "err");
      } finally {
        setLangInstallProgress(null);
      }
    },
    [langInstallProgress, refreshMeta, toast],
  );

  // Media control helpers
  const seekTo = useCallback((t: number) => {
    const clamped = Math.max(0, t);
    setCurrentTime(clamped);
    if (mediaRef.current) {
      try {
        mediaRef.current.currentTime = clamped;
      } catch {
        // ignore before metadata
      }
    }
  }, []);

  const togglePlay = useCallback(() => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  }, []);

  const skipBy = useCallback(
    (delta: number) => {
      const el = mediaRef.current;
      const base = el ? el.currentTime : currentTime;
      const maxD = duration || el?.duration || 99999;
      seekTo(Math.max(0, Math.min(maxD, base + delta)));
    },
    [currentTime, duration, seekTo],
  );

  const handleTimeUpdate = useCallback(
    (t: number) => {
      setCurrentTime(t);
      if (loopActiveCue && sessionRef.current?.cues?.length) {
        const targetIdx =
          selectedCueIndex !== null ? selectedCueIndex : activeCueIndex;
        const c = targetIdx >= 0 ? sessionRef.current.cues[targetIdx] : null;
        if (c && t >= c.end - 0.04 && mediaRef.current && !mediaRef.current.paused) {
          mediaRef.current.currentTime = Math.max(0, c.start + 0.01);
        }
      }
    },
    [loopActiveCue, selectedCueIndex, activeCueIndex],
  );

  const setInAtPlayhead = useCallback(() => {
    const targetIdx = selectedCueIndex !== null ? selectedCueIndex : activeCueIndex;
    if (targetIdx < 0 || !sessionRef.current?.cues?.[targetIdx]) {
      toast("ابتدا یک خط زیرنویس را انتخاب کنید", "info");
      return;
    }
    const t = Number(currentTime.toFixed(3));
    mutateCues(
      (prev) =>
        prev.map((c, i) =>
          i === targetIdx
            ? { ...c, start: t, end: c.end <= t ? Number((t + 0.5).toFixed(3)) : c.end }
            : c,
        ),
      { commitUndo: true },
    );
    toast(`زمان شروع خط #${targetIdx + 1} روی ${t.toFixed(2)}s تنظیم شد`, "ok");
  }, [selectedCueIndex, activeCueIndex, currentTime, mutateCues, toast]);

  const setOutAtPlayhead = useCallback(() => {
    const targetIdx = selectedCueIndex !== null ? selectedCueIndex : activeCueIndex;
    if (targetIdx < 0 || !sessionRef.current?.cues?.[targetIdx]) {
      toast("ابتدا یک خط زیرنویس را انتخاب کنید", "info");
      return;
    }
    const t = Number(currentTime.toFixed(3));
    mutateCues(
      (prev) =>
        prev.map((c, i) =>
          i === targetIdx ? { ...c, end: Math.max(c.start + 0.15, t) } : c,
        ),
      { commitUndo: true },
    );
    toast(`زمان پایان خط #${targetIdx + 1} روی ${t.toFixed(2)}s تنظیم شد`, "ok");
  }, [selectedCueIndex, activeCueIndex, currentTime, mutateCues, toast]);

  // Global NLE Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "s" && !e.shiftKey) {
        e.preventDefault();
        void saveSessionNow().then(() => toast("ذخیره شد", "ok"));
        return;
      }
      if (mod && e.key.toLowerCase() === "f") {
        const searchEl = document.getElementById("trCueSearchInput") as HTMLInputElement | null;
        if (searchEl) {
          e.preventDefault();
          searchEl.focus();
          searchEl.select();
        }
        return;
      }

      const tag = (document.activeElement?.tagName || "").toUpperCase();
      const inInput = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);
      if (mod && !inInput && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
        return;
      }
      if (inInput || openDrawer !== null || confirmReq !== null) return;

      if (e.code === "Space" && tag !== "BUTTON") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePlay();
      } else if (e.key.toLowerCase() === "j") {
        e.preventDefault();
        skipBy(-5);
      } else if (e.key.toLowerCase() === "l") {
        e.preventDefault();
        skipBy(5);
      } else if (e.key === "[") {
        e.preventDefault();
        setInAtPlayhead();
      } else if (e.key === "]") {
        e.preventDefault();
        setOutAtPlayhead();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    saveSessionNow,
    toast,
    performUndo,
    performRedo,
    openDrawer,
    confirmReq,
    togglePlay,
    skipBy,
    setInAtPlayhead,
    setOutAtPlayhead,
  ]);

  // Domain Actions
  const runAutoDetectAudioLang = useCallback(
    async (quietIfFailed = false, targetSess?: TranslationSession) => {
      const s = targetSess || sessionRef.current;
      if (!s?.media?.storedFile) return;
      await runTrackedJob<{ session: TranslationSession; detection?: { language?: string; faName?: string; percent?: number } }>(
        () =>
          apiJson(`/api/translations/${encodeURIComponent(s.id)}/detect-language`, {
            method: "POST",
            body: { session: s, autoApply: true },
          }),
        async (res) => {
          setSession(res.session);
          await refreshMeta();
          const det = res.detection;
          if (det?.language) {
            toast(`زبان گفتار تشخیص داده شد: ${det.faName || det.language} (${det.percent || 0}٪)`, "ok");
          } else if (!quietIfFailed) {
            toast("گفتاری برای تشخیص زبان در فایل یافت نشد", "err");
          }
        },
      );
    },
    [runTrackedJob, refreshMeta, toast],
  );

  const handleUploadMedia = useCallback(
    async (file: File) => {
      const s = sessionRef.current;
      if (!s) return;
      setUploadPct(2);
      try {
        await saveSessionNow();
        const res = await uploadBinaryWithProgress<{ session: TranslationSession }>(
          `/api/translations/${encodeURIComponent(s.id)}/upload-media`,
          file,
          (pct) => setUploadPct(pct),
        );
        setSession(res.session);
        setDuration(res.session.media?.duration || 0);
        setCurrentTime(0);
        setAudioMode("original");
        toast(`فایل «${file.name}» بارگذاری شد — تشخیص خودکار زبان...`, "ok");
        await runAutoDetectAudioLang(true, res.session);
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در آپلود فایل", "err");
      } finally {
        setUploadPct(null);
      }
    },
    [saveSessionNow, toast, runAutoDetectAudioLang],
  );

  const handleImportSubtitle = useCallback(
    async (file: File) => {
      const s = sessionRef.current;
      if (!s) return;
      try {
        const content = await file.text();
        await saveSessionNow();
        const res = await apiJson<{ session: TranslationSession; cuesCount: number; detectedLang: string }>(
          `/api/translations/${encodeURIComponent(s.id)}/import-subtitle`,
          { method: "POST", body: { filename: file.name, content } },
        );
        setSession(res.session);
        toast(
          `${res.cuesCount} خط زیرنویس وارد شد (زبان مبدأ: ${langLabel(res.detectedLang, catalog)})`,
          "ok",
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در واردکردن زیرنویس", "err");
      }
    },
    [saveSessionNow, catalog, toast],
  );

  const handleImportUrl = useCallback(
    async (url: string, quality: string, grabSubtitles: boolean) => {
      const s = sessionRef.current;
      if (!s) return;
      await runTrackedJob<{ session: TranslationSession; grabbedCues?: number }>(
        () =>
          apiJson(`/api/translations/${encodeURIComponent(s.id)}/import-url`, {
            method: "POST",
            body: { session: s, url, quality, grabSubtitles },
          }),
        async (res) => {
          setSession(res.session);
          setDuration(res.session.media?.duration || 0);
          const capNote = res.grabbedCues ? ` + ${res.grabbedCues} خط زیرنویس آماده دریافت شد` : "";
          toast(`ویدیو از لینک دریافت شد${capNote}`, "ok");
          if (!res.grabbedCues) await runAutoDetectAudioLang(true, res.session);
        },
      );
    },
    [runTrackedJob, toast, runAutoDetectAudioLang],
  );

  const handleExtractAndTranslate = useCallback(
    async (alsoTranslate: boolean) => {
      const s = sessionRef.current;
      if (!s) return;
      await runTrackedJob<{ session: TranslationSession; cuesCount: number }>(
        () =>
          apiJson(`/api/translations/${encodeURIComponent(s.id)}/extract-and-translate`, {
            method: "POST",
            body: { session: s, alsoTranslate },
          }),
        (res) => {
          setSession(res.session);
          toast(
            alsoTranslate
              ? `${res.cuesCount} خط زیرنویس استخراج و ترجمه شد`
              : `${res.cuesCount} خط زیرنویس با TinyASR استخراج شد`,
            "ok",
          );
        },
      );
    },
    [runTrackedJob, toast],
  );

  const handleTranslateCues = useCallback(
    async (cueIndices?: number[]) => {
      const s = sessionRef.current;
      if (!s) return;
      await runTrackedJob<{ session: TranslationSession; count: number }>(
        () =>
          apiJson(`/api/translations/${encodeURIComponent(s.id)}/run`, {
            method: "POST",
            body: cueIndices ? { session: s, cueIndices } : { session: s },
          }),
        (res) => {
          setSession(res.session);
          toast(
            s.inputType === "text"
              ? "ترجمه آفلاین متن انجام شد"
              : `${res.count} خط زیرنویس ترجمه شد`,
            "ok",
          );
        },
      );
    },
    [runTrackedJob, toast],
  );

  const handleRetranslateCue = useCallback(
    async (idx: number) => {
      const s = sessionRef.current;
      if (!s) return;
      setRetranslatingIdx(idx);
      try {
        pushUndo();
        await saveSessionNow();
        const res = await apiJson<{ session: TranslationSession }>(
          `/api/translations/${encodeURIComponent(s.id)}/translate-cue`,
          { method: "POST", body: { cueIndex: idx } },
        );
        setSession(res.session);
        toast(`خط #${idx + 1} بازترجمه شد`, "ok");
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در بازترجمه خط", "err");
      } finally {
        setRetranslatingIdx(null);
      }
    },
    [pushUndo, saveSessionNow, toast],
  );

  const handlePreviewOrDubCue = useCallback(
    async (idx: number) => {
      const s = sessionRef.current;
      if (!s) return;
      const cue = s.cues?.[idx];
      if (!cue?.translatedText?.trim()) return;

      // If audio is already generated & text unchanged, play immediately
      if (cue.dubAudioUrl) {
        if (!cuePreviewAudioRef.current) cuePreviewAudioRef.current = new Audio();
        cuePreviewAudioRef.current.src = `${cue.dubAudioUrl}?v=${Date.now()}`;
        cuePreviewAudioRef.current.play().catch(() => {});
        return;
      }

      setDubbingCueIdx(idx);
      try {
        await saveSessionNow();
        const res = await apiJson<{
          session: TranslationSession;
          audioUrl: string;
          duration: number;
          speed: number;
          overflow: boolean;
        }>(`/api/translations/${encodeURIComponent(s.id)}/dub-cue`, {
          method: "POST",
          body: { cueIndex: idx, dubConfig: s.dubConfig || {} },
        });
        setSession(res.session);
        if (!cuePreviewAudioRef.current) cuePreviewAudioRef.current = new Audio();
        cuePreviewAudioRef.current.src = `${res.audioUrl}?v=${Date.now()}`;
        cuePreviewAudioRef.current.play().catch(() => {});
        toast(
          res.overflow
            ? `پیش‌شنود خط #${idx + 1} آماده شد (هشدار: سرعت ${res.speed}× به سقف رسید)`
            : `صدای دوبله خط #${idx + 1} آماده و پخش شد`,
          res.overflow ? "info" : "ok",
        );
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در تولید دوبله این خط", "err");
      } finally {
        setDubbingCueIdx(null);
      }
    },
    [saveSessionNow, toast],
  );

  const handleQuickInstallNeeded = useCallback(async () => {
    const s = sessionRef.current;
    if (!s || !status) return;
    const src = s.sourceLang || "en";
    const tgt = s.targetLang || "fa";
    const srcInfo = findLangInfo(src, catalog);
    const missingTr = [src, tgt].filter((c) => !(status.tinytranslate?.installed_langs || []).includes(c));
    const needAsr = Boolean(s.inputType === "media" && srcInfo.asrSupported && !srcInfo.asrInstalled);
    const langs = Array.from(new Set([...missingTr, ...(needAsr ? [src] : [])]));

    await runTrackedJob(
      () =>
        apiJson("/api/languages/install", {
          method: "POST",
          body: {
            langs: langs.length ? langs : [src, tgt],
            includeTranslate: missingTr.length > 0,
            includeAsr: needAsr,
          },
        }),
      async () => {
        await refreshMeta();
        toast("مدل‌های موردنیاز با موفقیت نصب شدند", "ok");
        if (s.inputType === "media" && s.media?.storedFile) {
          await handleExtractAndTranslate(true);
        }
      },
    );
  }, [status, catalog, runTrackedJob, refreshMeta, toast, handleExtractAndTranslate]);

  const handleEnqueueBatchFiles = useCallback(
    async (files: FileList, opts: { exportVideo: boolean; runDub: boolean }) => {
      const s = sessionRef.current;
      const sourceLang = s?.sourceLang || "en";
      const targetLang = s?.targetLang || "fa";
      const createdIds: { sessionId: string; label: string; isSubtitle: boolean }[] = [];

      toast(`در حال آپلود ${files.length} فایل برای صف دسته‌ای...`, "info");
      for (const file of Array.from(files)) {
        try {
          const isSub = /\.(srt|vtt|ass|ssa)$/i.test(file.name);
          const created = await apiJson<TranslationSession>("/api/translations", {
            method: "POST",
            body: {
              title: file.name.replace(/\.[^.]+$/, ""),
              inputType: isSub ? "subtitle" : "media",
              sourceLang,
              targetLang,
            },
          });
          if (isSub) {
            const content = await file.text();
            await apiJson(`/api/translations/${encodeURIComponent(created.id)}/import-subtitle`, {
              method: "POST",
              body: { filename: file.name, content },
            });
          } else {
            await uploadBinaryWithProgress(
              `/api/translations/${encodeURIComponent(created.id)}/upload-media`,
              file,
            );
          }
          createdIds.push({ sessionId: created.id, label: file.name, isSubtitle: isSub });
        } catch (err) {
          toast(`خطا در افزودن «${file.name}»: ${(err as Error).message}`, "err");
        }
      }
      if (!createdIds.length) return;
      try {
        const res = await apiJson<BatchQueueState>("/api/batch", {
          method: "POST",
          body: {
            items: createdIds.map((x) => ({
              kind: "file",
              label: x.label,
              sessionId: x.sessionId,
              isSubtitle: x.isSubtitle,
            })),
            sourceLang,
            targetLang,
            exportVideo: opts.exportVideo,
            runDub: opts.runDub,
            videoExportConfig: s?.videoExportConfig,
            dubConfig: s?.dubConfig,
          },
        });
        setBatchState(res);
        setInspectorTab("batch");
        toast(`${createdIds.length} مورد به صف پردازش دسته‌ای اضافه شد`, "ok");
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در شروع صف", "err");
      }
    },
    [toast],
  );

  const handleEnqueueBatchUrls = useCallback(
    async (urls: string[], opts: { quality: string; exportVideo: boolean; runDub: boolean }) => {
      const s = sessionRef.current;
      try {
        const res = await apiJson<BatchQueueState>("/api/batch", {
          method: "POST",
          body: {
            items: urls.map((u) => ({ kind: "url", url: u, label: u, quality: opts.quality })),
            sourceLang: s?.sourceLang || "en",
            targetLang: s?.targetLang || "fa",
            exportVideo: opts.exportVideo,
            runDub: opts.runDub,
            videoExportConfig: s?.videoExportConfig,
            dubConfig: s?.dubConfig,
          },
        });
        setBatchState(res);
        setInspectorTab("batch");
        toast(`${urls.length} لینک به صف پردازش دسته‌ای اضافه شد`, "ok");
      } catch (err) {
        toast(err instanceof Error ? err.message : "خطا در شروع صف لینک‌ها", "err");
      }
    },
    [toast],
  );

  // Keep undo buttons reactive via undoVersion
  const canUndo = undoVersion >= 0 && historyRef.current.canUndo();
  const canRedo = undoVersion >= 0 && historyRef.current.canRedo();

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink1">
      <TopBar
        title={session?.title || ""}
        onTitleChange={(title) => patchSession({ title })}
        saveState={saveState}
        status={status}
        canUndo={canUndo}
        canRedo={canRedo}
        theme={theme}
        onNewSession={async () => {
          await saveSessionNow();
          await createAndOpenSession(session?.inputType || "media");
          toast("جلسه ترجمه و زیرنویس جدید ایجاد شد", "ok");
        }}
        onOpenArchive={() => setOpenDrawer("archive")}
        onUndo={performUndo}
        onRedo={performRedo}
        onOpenSettings={(tab = "system") => {
          setSettingsTab(tab);
          setOpenDrawer("settings");
        }}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      />

      {session ? (
        <>
          <CommandBar
            session={session}
            liveMode={liveMode}
            catalog={catalog}
            status={status}
            activeJob={activeJob}
            onChangeInputType={(inputType) => patchSession({ inputType })}
            onToggleLiveMode={setLiveMode}
            onChangeSourceLang={(nextSrc) => {
              const li = findLangInfo(nextSrc, catalog);
              const nextTgt =
                session.targetLang === nextSrc || !session.targetLang
                  ? nextSrc === "fa"
                    ? "en"
                    : "fa"
                  : session.targetLang;
              patchSession({
                sourceLang: nextSrc,
                targetLang: nextTgt,
                asrModel: li.asrInstalledModel || li.asrModel || "",
              });
            }}
            onChangeTargetLang={(nextTgt) => {
              const nextSrc =
                nextTgt === session.sourceLang
                  ? session.targetLang || (nextTgt === "fa" ? "en" : "fa")
                  : session.sourceLang;
              patchSession({ sourceLang: nextSrc, targetLang: nextTgt });
            }}
            onSwapLangs={() => {
              const prevSrc = session.sourceLang || "en";
              const prevTgt = session.targetLang || (prevSrc === "fa" ? "en" : "fa");
              const li = findLangInfo(prevTgt, catalog);
              patchSession({
                sourceLang: prevTgt,
                targetLang: prevSrc,
                asrModel: li.asrInstalledModel || li.asrModel || "",
              });
            }}
            onPatchSession={(p) => patchSession(p)}
            onOpenSettings={(tab) => {
              setSettingsTab(tab);
              setOpenDrawer("settings");
            }}
            onQuickInstallNeeded={() => void handleQuickInstallNeeded()}
            onCancelJob={() => {
              if (!activeJob?.jobId) return;
              setActiveJob((prev) => (prev ? { ...prev, cancelling: true } : prev));
              void apiJson(`/api/jobs/${encodeURIComponent(activeJob.jobId)}/cancel`, {
                method: "POST",
              }).catch(() => {});
            }}
            onResetAll={() => {
              const hasAnything =
                Boolean(session.media?.storedFile) ||
                (session.cues || []).length > 0 ||
                Boolean(session.sourceText?.trim()) ||
                Boolean(session.translatedText?.trim()) ||
                Object.keys(session.outputs || {}).length > 0;
              if (!hasAnything) {
                toast("فضای ترجمه همین الان خالی است", "info");
                return;
              }
              setConfirmReq({
                title: "پاک‌سازی کامل جلسه فعال",
                description:
                  "فایل ویدیو/صوت، تمام خطوط زیرنویس، ترجمه‌ها و خروجی‌های ساخته‌شده این جلسه حذف خواهند شد. ادامه می‌دهید؟",
                confirmLabel: "پاک‌سازی کامل",
                destructive: true,
                onConfirm: async () => {
                  try {
                    mediaRef.current?.pause();
                  } catch {
                    // ignore
                  }
                  const res = await apiJson<{ session: TranslationSession; freed_mb: number }>(
                    `/api/translations/${encodeURIComponent(session.id)}/reset`,
                    { method: "POST", body: {} },
                  );
                  historyRef.current.clear();
                  setUndoVersion((v) => v + 1);
                  setSession(res.session);
                  setWaveform(null);
                  setCurrentTime(0);
                  setDuration(0);
                  setSelectedCueIndex(null);
                  const note = res.freed_mb > 0 ? ` (${res.freed_mb} MB آزاد شد)` : "";
                  toast(`پاک‌سازی کامل انجام شد${note}`, "ok");
                },
              });
            }}
          />

          {liveMode ? (
            <LiveCaptionsWorkspace
              sourceLang={session.sourceLang || "en"}
              targetLang={session.targetLang || "fa"}
              tone={session.tone || "neutral"}
              useGlossary={session.useGlossary !== false}
              catalog={catalog}
              onDetectedSourceLang={(code) => {
                const li = findLangInfo(code, catalog);
                patchSession({
                  sourceLang: code,
                  targetLang:
                    session.targetLang === code ? (code === "fa" ? "en" : "fa") : session.targetLang,
                  asrModel: li.asrInstalledModel || li.asrModel || "",
                });
              }}
              onOpenSavedSession={(saved) => {
                historyRef.current.clear();
                setUndoVersion((v) => v + 1);
                setSession(saved);
                setLiveMode(false);
              }}
              onToast={(m, k) => toast(m, k)}
            />
          ) : session.inputType === "text" ? (
            <TextModeWorkspace
              session={session}
              catalog={catalog}
              busy={Boolean(activeJob)}
              onPushUndo={pushUndo}
              onPatchSession={(p) => patchSession(p)}
              onAutoDetect={async () => {
                if (!session.sourceText.trim()) return;
                try {
                  const res = await apiJson<{ sourceLang: string; targetLang: string }>(
                    "/api/translate/detect",
                    { method: "POST", body: { text: session.sourceText } },
                  );
                  patchSession({ sourceLang: res.sourceLang, targetLang: res.targetLang });
                  toast(
                    `زبان تشخیص داده شد: ${langLabel(res.sourceLang, catalog)} ← ${langLabel(res.targetLang, catalog)}`,
                    "ok",
                  );
                } catch (err) {
                  toast((err as Error).message, "err");
                }
              }}
              onRunTranslate={() => void handleTranslateCues()}
              onToast={(m, k) => toast(m, k)}
            />
          ) : (
            <>
              {/* Classic NLE Center Stage */}
              <main className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 lg:flex-row lg:overflow-hidden">
                {/* Right Column (RTL inline-start): Player + 5-Tab Inspector */}
                <aside className="flex shrink-0 flex-col gap-3 lg:w-[432px] lg:overflow-hidden">
                  {session.inputType === "media" && (
                    <MediaPlayer
                      session={session}
                      catalog={catalog}
                      mediaRef={mediaRef}
                      currentTime={currentTime}
                      duration={duration}
                      isPlaying={isPlaying}
                      playbackRate={playbackRate}
                      loopActiveCue={loopActiveCue}
                      audioMode={audioMode}
                      muted={muted}
                      activeCue={activeCue}
                      detectBusy={Boolean(activeJob)}
                      onTimeUpdate={handleTimeUpdate}
                      onDurationChange={setDuration}
                      onPlayStateChange={setIsPlaying}
                      onTogglePlay={togglePlay}
                      onSkip={skipBy}
                      onCycleRate={() =>
                        setPlaybackRate((r) => {
                          const i = PLAYBACK_RATES.indexOf(r);
                          return PLAYBACK_RATES[(i + 1) % PLAYBACK_RATES.length];
                        })
                      }
                      onToggleLoop={() => setLoopActiveCue((v) => !v)}
                      onChangeAudioMode={setAudioMode}
                      onToggleMute={() => setMuted((m) => !m)}
                      onDetectLanguage={() => void runAutoDetectAudioLang(false)}
                      onPickDetectedLang={(code) => {
                        const li = findLangInfo(code, catalog);
                        patchSession({
                          sourceLang: code,
                          targetLang:
                            session.targetLang === code
                              ? code === "fa"
                                ? "en"
                                : "fa"
                              : session.targetLang,
                          asrModel: li.asrInstalledModel || li.asrModel || "",
                        });
                      }}
                      onUploadFile={(f) => void handleUploadMedia(f)}
                    />
                  )}

                  <InspectorPanel
                    activeTab={inspectorTab}
                    onTabChange={setInspectorTab}
                    session={session}
                    status={status}
                    ttsInfo={ttsInfo}
                    uploadPct={uploadPct}
                    busy={Boolean(activeJob)}
                    batchState={batchState}
                    onUploadMedia={(f) => void handleUploadMedia(f)}
                    onImportSubtitle={(f) => void handleImportSubtitle(f)}
                    onImportUrl={(u, q, subs) => void handleImportUrl(u, q, subs)}
                    onExtractAndTranslate={(tr) => void handleExtractAndTranslate(tr)}
                    onTranslateAllCues={() => void handleTranslateCues()}
                    onCleanupMedia={() =>
                      setConfirmReq({
                        title: "پاک‌سازی فایل رسانه خام",
                        description:
                          "فایل ویدیو/صوت خام از دیسک حذف شود؟ تمام زیرنویس‌ها، متن ترجمه و خروجی‌های قبلی حفظ می‌شوند.",
                        confirmLabel: "پاک‌سازی فایل خام",
                        destructive: true,
                        onConfirm: async () => {
                          const res = await apiJson<{ session: TranslationSession; freed_mb: number }>(
                            `/api/translations/${encodeURIComponent(session.id)}/cleanup-media`,
                            { method: "POST", body: {} },
                          );
                          setSession(res.session);
                          setWaveform(null);
                          toast(`${res.freed_mb} مگابایت فضا آزاد شد`, "ok");
                        },
                      })
                    }
                    onUpdateVideoConfig={(patch: Partial<VideoExportConfig>) => {
                      const nextCfg = resolveVideoConfig({
                        ...(session.videoExportConfig || {}),
                        ...patch,
                      });
                      patchSession({ videoExportConfig: nextCfg });
                    }}
                    onExportVideo={() =>
                      void runTrackedJob<{ session: TranslationSession; video: { size_mb: number } }>(
                        () =>
                          apiJson(`/api/translations/${encodeURIComponent(session.id)}/export-video`, {
                            method: "POST",
                            body: { session: sessionRef.current },
                          }),
                        (res) => {
                          setSession(res.session);
                          toast(`ویدیوی زیرنویس‌دار آماده شد (${res.video.size_mb} MB)`, "ok");
                        },
                      )
                    }
                    onUpdateDubConfig={(patch: Partial<DubConfig>) => {
                      const nextDub: DubConfig = {
                        engine: session.dubConfig?.engine || "pokka",
                        voice: session.dubConfig?.voice || "fa",
                        profileId: session.dubConfig?.profileId || "builtin-dub",
                        originalGain: session.dubConfig?.originalGain ?? 0.15,
                        maxSpeed: session.dubConfig?.maxSpeed ?? 1.35,
                        ...patch,
                      };
                      patchSession({ dubConfig: nextDub });
                    }}
                    onRunDub={() =>
                      void runTrackedJob<{ session: TranslationSession; dub: { cuesDubbed: number; size_mb: number } }>(
                        () =>
                          apiJson(`/api/translations/${encodeURIComponent(session.id)}/dub`, {
                            method: "POST",
                            body: { session: sessionRef.current },
                          }),
                        (res) => {
                          setSession(res.session);
                          setAudioMode("dub");
                          toast(
                            `دوبلهٔ خودکار ${res.dub.cuesDubbed} خط آماده شد (${res.dub.size_mb} MB) — حالت «دوبله» فعال شد`,
                            "ok",
                          );
                        },
                      )
                    }
                    onRefreshExports={async () => {
                      try {
                        await saveSessionNow();
                        const res = await apiJson<{ session: TranslationSession }>(
                          `/api/translations/${encodeURIComponent(session.id)}/export-files`,
                          { method: "POST", body: {} },
                        );
                        setSession(res.session);
                        toast("فایل‌های SRT، VTT، ASS و TXT بروزرسانی شدند", "ok");
                      } catch (err) {
                        toast((err as Error).message, "err");
                      }
                    }}
                    onCopyAllText={async () => {
                      const joined =
                        (session.cues || [])
                          .map((c) => String(c.translatedText || "").trim())
                          .filter(Boolean)
                          .join("\n") ||
                        session.translatedText ||
                        "";
                      try {
                        await navigator.clipboard.writeText(joined);
                        toast("کل متن ترجمه‌شده در کلیپ‌بورد کپی شد", "ok");
                      } catch {
                        toast("دسترسی کلیپ‌بورد در دسترس نیست", "err");
                      }
                    }}
                    onEnqueueBatchFiles={(files, opts) => void handleEnqueueBatchFiles(files, opts)}
                    onEnqueueBatchUrls={(urls, opts) => void handleEnqueueBatchUrls(urls, opts)}
                    onCancelBatch={async () => {
                      const res = await apiJson<BatchQueueState>("/api/batch/cancel", { method: "POST", body: {} });
                      setBatchState(res);
                      toast("توقف صف دسته‌ای درخواست شد", "info");
                    }}
                    onClearBatch={async () => {
                      const res = await apiJson<BatchQueueState>("/api/batch/clear", { method: "POST", body: {} });
                      setBatchState(res);
                    }}
                    onOpenSession={(id) => void openSessionById(id)}
                  />
                </aside>

                {/* Left Column (RTL inline-end): Full-Height Virtualized Bilingual Cue Editor */}
                <CueEditor
                  session={session}
                  catalog={catalog}
                  activeCueIndex={activeCueIndex}
                  selectedCueIndex={selectedCueIndex}
                  busy={Boolean(activeJob)}
                  retranslatingIdx={retranslatingIdx}
                  dubbingCueIdx={dubbingCueIdx}
                  onSelectCue={setSelectedCueIndex}
                  onSeekCue={(idx) => {
                    setSelectedCueIndex(idx);
                    const c = session.cues?.[idx];
                    if (c) {
                      seekTo(c.start + 0.02);
                      mediaRef.current?.play().catch(() => {});
                    }
                  }}
                  onPushUndo={pushUndo}
                  onMutateCues={mutateCues}
                  onRetranslateCue={(idx) => void handleRetranslateCue(idx)}
                  onRetranslateIndices={(idxs) => void handleTranslateCues(idxs)}
                  onRetranslateAll={() => void handleTranslateCues()}
                  onPreviewOrDubCue={(idx) => void handlePreviewOrDubCue(idx)}
                  onToast={(m, k, act) => toast(m, k, act)}
                />
              </main>

              {/* Bottom Docked Collapsible Audio Waveform & Subtitle Timeline */}
              <WaveformTimeline
                cues={session.cues || []}
                waveform={waveform}
                loadingWaveform={loadingWaveform}
                duration={duration}
                currentTime={currentTime}
                activeCueIndex={activeCueIndex}
                selectedCueIndex={selectedCueIndex}
                collapsed={timelineCollapsed}
                onToggleCollapsed={() => setTimelineCollapsed((v) => !v)}
                onSeek={seekTo}
                onSelectCue={setSelectedCueIndex}
                onUpdateCueTiming={(idx, start, end, commitUndo) => {
                  mutateCues(
                    (prev) =>
                      prev.map((c, i) => (i === idx ? { ...c, start, end } : c)),
                    { commitUndo },
                  );
                }}
                onSetInAtPlayhead={setInAtPlayhead}
                onSetOutAtPlayhead={setOutAtPlayhead}
              />
            </>
          )}
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center text-[13.5px] text-ink3">
          در حال بارگذاری استودیو...
        </div>
      )}

      {/* Mutually Exclusive Accessible Slide-Over Drawers */}
      <ArchiveDrawer
        open={openDrawer === "archive"}
        activeId={session?.id || null}
        catalog={catalog}
        onOpenChange={(o) => setOpenDrawer(o ? "archive" : null)}
        onOpenSession={(id) => void openSessionById(id)}
        onDeletedActive={async () => {
          const { sessions } = await apiJson<{ sessions: { id: string }[] }>("/api/translations");
          if (sessions.length) await openSessionById(sessions[0].id);
          else await createAndOpenSession("media");
        }}
        onRenamedActive={(id, title) => {
          if (session?.id === id) setSession((prev) => (prev ? { ...prev, title } : prev));
        }}
        onConfirm={setConfirmReq}
        onToast={(m, k) => toast(m, k)}
      />

      <SettingsDrawer
        open={openDrawer === "settings"}
        activeTab={settingsTab}
        status={status}
        catalog={catalog}
        ttsInfo={ttsInfo}
        langInstallProgress={langInstallProgress}
        onOpenChange={(o) => setOpenDrawer(o ? "settings" : null)}
        onTabChange={setSettingsTab}
        onStartLangInstall={(payload, okMsg) => void startLangInstall(payload, okMsg)}
        onCancelLangInstall={() => {
          if (langInstallProgress?.jobId) {
            void apiJson(`/api/jobs/${encodeURIComponent(langInstallProgress.jobId)}/cancel`, {
              method: "POST",
            }).catch(() => {});
          }
        }}
        onMetaChanged={refreshMeta}
        onConfirm={setConfirmReq}
        onToast={(m, k) => toast(m, k)}
      />

      <ConfirmDialog request={confirmReq} onClose={() => setConfirmReq(null)} />
      <ToastHost items={toasts} onDismiss={dismissToast} />
    </div>
  );
}
