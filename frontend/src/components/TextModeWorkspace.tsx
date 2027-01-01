/* Side-by-Side Offline Text Translation Workspace */
import { ClipboardPaste, Copy, Download, Languages, Sparkles, Trash2, Wand2 } from "lucide-react";
import type { LanguageCatalog, TranslationSession } from "@/types";
import { sessionDownloadUrl } from "@/lib/api";
import { langDir, langLabel, normalizePersianSubtitle } from "@/lib/persian-qa";

interface TextModeWorkspaceProps {
  session: TranslationSession;
  catalog: LanguageCatalog | null;
  busy: boolean;
  onPushUndo: () => void;
  onPatchSession: (patch: Partial<TranslationSession>) => void;
  onAutoDetect: () => void;
  onRunTranslate: () => void;
  onToast: (msg: string, kind?: "ok" | "err" | "info") => void;
}

export function TextModeWorkspace({
  session,
  catalog,
  busy,
  onPushUndo,
  onPatchSession,
  onAutoDetect,
  onRunTranslate,
  onToast,
}: TextModeWorkspaceProps) {
  const srcLang = session.sourceLang || "en";
  const tgtLang = session.targetLang || "fa";
  const srcText = session.sourceText || "";
  const tgtText = session.translatedText || "";
  const srcWords = srcText.trim() ? srcText.trim().split(/\s+/).length : 0;
  const srcLines = srcText.trim() ? srcText.trim().split(/\r?\n/).filter(Boolean).length : 0;
  const txtDl = sessionDownloadUrl(session.outputs?.translatedTxt, session.title, "translated", ".txt");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4">
      <section className="mx-auto flex w-full max-w-[1320px] flex-1 flex-col gap-4 rounded-xl border border-line bg-surface p-5">
        <div className="grid flex-1 grid-cols-1 gap-4 md:grid-cols-2">
          {/* Source Text Pane */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <label htmlFor="textSrcArea" className="font-bold text-ink1">
                متن مبدأ ({langLabel(srcLang, catalog)})
              </label>
              <div className="flex items-center gap-2">
                <span className="text-[11.5px] text-ink3">
                  <span className="mono">{srcWords}</span> کلمه · <span className="mono">{srcLines}</span> خط
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const clip = await navigator.clipboard.readText();
                      if (clip) {
                        onPushUndo();
                        onPatchSession({ sourceText: clip });
                      }
                    } catch {
                      onToast("دسترسی خواندن کلیپ‌بورد در دسترس نیست", "err");
                    }
                  }}
                  className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-ink2 hover:bg-raised hover:text-ink1"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>چسباندن</span>
                </button>
                <button
                  type="button"
                  onClick={onAutoDetect}
                  disabled={!srcText.trim()}
                  className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-accenttext hover:bg-raised disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>تشخیص زبان</span>
                </button>
              </div>
            </div>

            <textarea
              id="textSrcArea"
              dir={langDir(srcLang, catalog)}
              value={srcText}
              onFocus={onPushUndo}
              onChange={(e) => onPatchSession({ sourceText: e.target.value })}
              placeholder="متن مبدأ را اینجا بنویسید یا پیست کنید..."
              className="min-h-[340px] flex-1 rounded-xl border border-linestrong bg-input p-3.5 text-[14px] leading-relaxed text-ink1 focus:border-accent focus:outline-none"
            />
          </div>

          {/* Target Text Pane */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <label htmlFor="textTgtArea" className="font-bold text-ink1">
                متن ترجمه‌شده ({langLabel(tgtLang, catalog)})
              </label>
              <div className="flex items-center gap-1.5">
                {tgtLang === "fa" && tgtText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onPushUndo();
                      const fixed = tgtText
                        .split("\n")
                        .map((line) => (line.trim() ? normalizePersianSubtitle(line, false) : ""))
                        .join("\n");
                      onPatchSession({ translatedText: fixed });
                      onToast("تایپوگرافی فارسی متن اصلاح شد", "ok");
                    }}
                    className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-accenttext hover:bg-raised"
                  >
                    <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>اصلاح فارسی</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={!tgtText.trim()}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(tgtText);
                      onToast("متن ترجمه‌شده کپی شد", "ok");
                    } catch {
                      onToast("دسترسی کلیپ‌بورد در دسترس نیست", "err");
                    }
                  }}
                  className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold text-ink2 hover:bg-raised hover:text-ink1 disabled:opacity-40"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>کپی</span>
                </button>
              </div>
            </div>

            <textarea
              id="textTgtArea"
              dir={langDir(tgtLang, catalog)}
              value={tgtText}
              onFocus={onPushUndo}
              onChange={(e) => onPatchSession({ translatedText: e.target.value })}
              placeholder="خروجی ترجمه آفلاین اینجا نمایش داده می‌شود و قابل ویرایش است..."
              className="min-h-[340px] flex-1 rounded-xl border border-accent/35 bg-input p-3.5 text-[14px] leading-relaxed text-ink1 focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy || !srcText.trim()}
              onClick={onRunTranslate}
              className="pressable inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-[13px] font-bold text-accentink hover:bg-accenthover disabled:opacity-45"
            >
              <Languages className="h-4 w-4" aria-hidden="true" />
              <span>ترجمه آفلاین متن</span>
            </button>
            <button
              type="button"
              disabled={!srcText && !tgtText}
              onClick={() => {
                onPushUndo();
                onPatchSession({ sourceText: "", translatedText: "" });
              }}
              className="pressable inline-flex items-center gap-1 rounded-lg px-3 py-2 text-[12.5px] font-semibold text-ink2 hover:bg-raised hover:text-ink1 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>پاک کردن</span>
            </button>
          </div>

          {txtDl.url && (
            <a
              href={txtDl.url}
              download={txtDl.filename}
              className="pressable inline-flex items-center gap-1.5 rounded-lg border border-linestrong bg-raised px-3 py-2 text-[12.5px] font-semibold text-ink1 hover:bg-hover"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>دانلود فایل TXT</span>
            </a>
          )}
        </div>
      </section>
    </div>
  );
}
