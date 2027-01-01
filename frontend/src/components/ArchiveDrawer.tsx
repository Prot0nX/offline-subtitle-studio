/* Accessible Slide-Over Archive Drawer with Search, Type Filter, Pinning & Inline Rename */
import { useEffect, useMemo, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, Pencil, Pin, Search, Trash2, X } from "lucide-react";
import type { InputType, LanguageCatalog, SessionSummary } from "@/types";
import { apiJson } from "@/lib/api";
import { findLangInfo, fmtClock } from "@/lib/persian-qa";
import type { ConfirmRequest } from "./ConfirmDialog";

interface ArchiveDrawerProps {
  open: boolean;
  activeId: string | null;
  catalog: LanguageCatalog | null;
  onOpenChange: (open: boolean) => void;
  onOpenSession: (id: string) => void;
  onDeletedActive: () => void;
  onRenamedActive: (id: string, title: string) => void;
  onConfirm: (req: ConfirmRequest) => void;
  onToast: (msg: string, kind?: "ok" | "err" | "info") => void;
}

export function ArchiveDrawer({
  open,
  activeId,
  catalog,
  onOpenChange,
  onOpenSession,
  onDeletedActive,
  onRenamedActive,
  onConfirm,
  onToast,
}: ArchiveDrawerProps) {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | InputType>("all");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const loadList = async () => {
    setLoading(true);
    try {
      const res = await apiJson<{ sessions: SessionSummary[] }>("/api/translations");
      setSessions(res.sessions || []);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در بارگذاری آرشیو", "err");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadList();
    } else {
      setRenamingId(null);
    }
  }, [open]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions
      .filter((s) => {
        if (typeFilter !== "all" && s.inputType !== typeFilter) return false;
        if (q && !String(s.title || "").toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [sessions, query, typeFilter]);

  const togglePin = async (s: SessionSummary) => {
    const nextPinned = !s.pinned;
    setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, pinned: nextPinned } : x)));
    try {
      const full = await apiJson<Record<string, unknown>>(
        `/api/translations/${encodeURIComponent(s.id)}`,
      );
      await apiJson(`/api/translations/${encodeURIComponent(s.id)}`, {
        method: "PUT",
        body: { ...full, pinned: nextPinned },
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در پین کردن جلسه", "err");
      void loadList();
    }
  };

  const commitRename = async (s: SessionSummary) => {
    const clean = renameValue.trim();
    setRenamingId(null);
    if (!clean || clean === s.title) return;
    setSessions((prev) => prev.map((x) => (x.id === s.id ? { ...x, title: clean } : x)));
    try {
      const full = await apiJson<Record<string, unknown>>(
        `/api/translations/${encodeURIComponent(s.id)}`,
      );
      await apiJson(`/api/translations/${encodeURIComponent(s.id)}`, {
        method: "PUT",
        body: { ...full, title: clean },
      });
      if (s.id === activeId) onRenamedActive(s.id, clean);
      onToast("نام جلسه تغییر کرد", "ok");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "خطا در تغییر نام", "err");
      void loadList();
    }
  };

  const fmtType = (t: InputType) => (t === "media" ? "ویدیو/صوت" : t === "subtitle" ? "زیرنویس" : "متن");

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay-backdrop" />
        <Dialog.Content
          dir="rtl"
          className="drawer-sheet w-[410px] max-w-[94vw] gap-3.5 p-5 focus:outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <Dialog.Title className="m-0 text-[15.5px] font-extrabold text-ink1">
              آرشیو جلسات ({sessions.length})
            </Dialog.Title>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="بستن آرشیو"
                className="pressable inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink2 hover:bg-raised hover:text-ink1"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          <Dialog.Description className="sr-only">
            جستجو، فیلتر، پین، تغییر نام یا حذف جلسات ذخیره‌شده
          </Dialog.Description>

          {/* Search & Filter Controls */}
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 inset-inline-start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-ink3"
                aria-hidden="true"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جستجو در عنوان جلسات..."
                className="w-full rounded-lg border border-linestrong bg-input py-1.5 ps-8 pe-3 text-[12.5px] text-ink1 focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "all", label: "همه" },
                  { id: "media", label: "ویدیو/صوت" },
                  { id: "subtitle", label: "زیرنویس" },
                  { id: "text", label: "متن خام" },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTypeFilter(id)}
                  className={`pressable rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${
                    typeFilter === id
                      ? "border-accent bg-accent text-accentink"
                      : "border-line bg-raised text-ink2 hover:text-ink1"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Sessions List */}
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pe-0.5">
            {loading && !sessions.length ? (
              <div className="py-6 text-center text-[12.5px] text-ink3">در حال بارگذاری...</div>
            ) : !visible.length ? (
              <div className="py-6 text-center text-[12.5px] text-ink3">
                جلسه‌ای با این جستجو یا فیلتر پیدا نشد.
              </div>
            ) : (
              visible.map((s) => {
                const isActive = s.id === activeId;
                const srcName = findLangInfo(s.sourceLang, catalog).faName;
                const tgtName = findLangInfo(s.targetLang, catalog).faName;

                return (
                  <div
                    key={s.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3 transition-colors ${
                      isActive
                        ? "border-accent bg-accentsoft/30"
                        : "border-line bg-raised/60 hover:border-linestrong"
                    }`}
                  >
                    <div
                      onClick={() => {
                        if (renamingId === s.id) return;
                        onOpenSession(s.id);
                        onOpenChange(false);
                      }}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      {renamingId === s.id ? (
                        <div
                          className="flex items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            autoFocus
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void commitRename(s);
                              if (e.key === "Escape") setRenamingId(null);
                            }}
                            className="min-w-0 flex-1 rounded border border-accent bg-input px-2 py-0.5 text-[12.5px] font-bold text-ink1 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void commitRename(s)}
                            aria-label="ذخیره نام"
                            className="rounded bg-accent p-1 text-accentink"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {s.pinned && (
                            <Pin className="h-3 w-3 shrink-0 text-gold" aria-hidden="true" />
                          )}
                          <span className="truncate text-[13px] font-bold text-ink1">
                            {s.title}
                          </span>
                        </div>
                      )}

                      <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-ink3">
                        <span>{fmtType(s.inputType)}</span>
                        <span>· {srcName} ← {tgtName}</span>
                        {s.cuesCount > 0 && (
                          <span className="mono">· {s.translatedCount}/{s.cuesCount} خط</span>
                        )}
                        {s.duration ? <span className="mono">· {fmtClock(s.duration)}</span> : null}
                        {s.hasRawMedia && s.mediaSizeMb ? (
                          <span className="mono">· {s.mediaSizeMb} MB</span>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => void togglePin(s)}
                        title={s.pinned ? "برداشتن پین" : "پین در بالای آرشیو"}
                        aria-label="پین جلسه"
                        className={`pressable rounded p-1.5 hover:bg-surface ${
                          s.pinned ? "text-gold" : "text-ink3 hover:text-ink1"
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(s.id);
                          setRenameValue(s.title);
                        }}
                        title="تغییر نام سریع"
                        aria-label="تغییر نام جلسه"
                        className="pressable rounded p-1.5 text-ink3 hover:bg-surface hover:text-ink1"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onConfirm({
                            title: "حذف کامل جلسه",
                            description: `آیا از حذف کامل جلسه «${s.title}» و تمام فایل‌های رسانه و خروجی آن مطمئن هستید؟`,
                            confirmLabel: "حذف کامل",
                            destructive: true,
                            onConfirm: async () => {
                              await apiJson(`/api/translations/${encodeURIComponent(s.id)}`, {
                                method: "DELETE",
                              });
                              onToast("جلسه ترجمه حذف شد", "ok");
                              if (s.id === activeId) {
                                onDeletedActive();
                                onOpenChange(false);
                              } else {
                                void loadList();
                              }
                            },
                          })
                        }
                        title="حذف کامل"
                        aria-label="حذف جلسه"
                        className="pressable rounded p-1.5 text-err hover:bg-errsoft"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
