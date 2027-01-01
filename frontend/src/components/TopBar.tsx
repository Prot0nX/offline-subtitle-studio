/* Tak Pulse Editorial Studio — Unified Topbar */
import {
  Archive,
  FilePlus2,
  Moon,
  Redo2,
  Settings2,
  Sun,
  Undo2,
} from "lucide-react";
import type { SettingsTab, StudioStatus } from "@/types";

interface TopBarProps {
  title: string;
  onTitleChange: (title: string) => void;
  saveState: string;
  status: StudioStatus | null;
  canUndo: boolean;
  canRedo: boolean;
  theme: "dark" | "light";
  onNewSession: () => void;
  onOpenArchive: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenSettings: (tab?: SettingsTab) => void;
  onToggleTheme: () => void;
}

export function TopBar({
  title,
  onTitleChange,
  saveState,
  status,
  canUndo,
  canRedo,
  theme,
  onNewSession,
  onOpenArchive,
  onUndo,
  onRedo,
  onOpenSettings,
  onToggleTheme,
}: TopBarProps) {
  const asr = status?.tinyasr;
  const asrCount = asr?.installed_models?.length || 0;
  const asrReady = Boolean(asr?.models_ready);

  const tr = status?.tinytranslate;
  const trCount = tr?.installed_langs?.length || 0;
  const trReady = Boolean(tr?.models_ready);

  return (
    <header className="z-40 flex min-h-[54px] shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-chrome px-4 py-1.5">
      {/* Brand + Inline Session Title */}
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-[14.5px] font-extrabold tracking-tight text-ink1">
          <span
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-[11.5px] font-black text-accentink"
            dir="ltr"
          >
            OS
          </span>
          <span className="hidden sm:inline">ترجمه و زیرنویس آفلاین</span>
        </div>

        <div className="h-4 w-px bg-line" aria-hidden="true" />

        <input
          type="text"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
          placeholder="عنوان ترجمه یا ویدیو..."
          aria-label="عنوان جلسه ترجمه"
          className="min-w-[130px] max-w-[260px] rounded-lg border border-transparent bg-transparent px-2.5 py-1 text-[13.5px] font-bold text-ink1 transition-colors hover:bg-raised focus:border-accent focus:bg-input focus:outline-none"
        />

        <span
          className="hidden whitespace-nowrap text-[11.5px] text-ink3 md:inline"
          aria-live="polite"
        >
          {saveState}
        </span>
      </div>

      {/* Status Pills + Global Controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => onOpenSettings("languages")}
          title="مدیریت مدل‌های گفتار TinyASR و تشخیص زبان صوتی TinyLID"
          className="pressable inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-raised px-2.5 py-1 text-[11.5px] font-semibold text-ink2 hover:border-linestrong hover:text-ink1"
        >
          <span className={`h-2 w-2 rounded-full ${asrReady ? "bg-ok" : "bg-warn"}`} />
          <span>
            {asrReady
              ? `TinyASR (${asrCount} مدل${asr?.lid_ready ? " · LID" : ""})`
              : "مدیریت TinyASR"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("languages")}
          title="مدیریت ۸۲ زبان آفلاین TinyTranslate"
          className="pressable inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-raised px-2.5 py-1 text-[11.5px] font-semibold text-ink2 hover:border-linestrong hover:text-ink1"
        >
          <span className={`h-2 w-2 rounded-full ${trReady ? "bg-ok" : "bg-warn"}`} />
          <span>
            {trReady
              ? `زبان‌ها (${trCount} نصب‌شده)`
              : tr?.binary_ready
                ? "نصب مدل زبان"
                : "TinyTranslate"}
          </span>
        </button>

        <div className="mx-0.5 hidden h-4 w-px bg-line sm:block" aria-hidden="true" />

        <button
          type="button"
          onClick={onNewSession}
          aria-label="جلسه جدید"
          className="pressable inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-[12px] font-semibold text-ink1 hover:bg-hover"
        >
          <FilePlus2 className="h-3.5 w-3.5 text-ink2" aria-hidden="true" />
          <span>جدید</span>
        </button>

        <button
          type="button"
          onClick={onOpenArchive}
          aria-label="آرشیو جلسات"
          className="pressable inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-[12px] font-semibold text-ink1 hover:bg-hover"
        >
          <Archive className="h-3.5 w-3.5 text-ink2" aria-hidden="true" />
          <span>آرشیو</span>
        </button>

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="بازگشت (Ctrl+Z)"
          title="بازگشت (Ctrl+Z)"
          className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-raised text-ink1 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="تکرار (Ctrl+Shift+Z)"
          title="تکرار (Ctrl+Shift+Z)"
          className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-raised text-ink1 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings("system")}
          aria-label="تنظیمات و سلامت سیستم"
          title="تنظیمات، واژه‌نامه و کلیدهای Gemini"
          className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-raised text-ink1 hover:bg-hover"
        >
          <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "تغییر به تم روشن" : "تغییر به تم تیره"}
          title={theme === "dark" ? "تم روشن" : "تم تیره"}
          className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-raised text-ink1 hover:bg-hover"
        >
          {theme === "dark" ? (
            <Sun className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
