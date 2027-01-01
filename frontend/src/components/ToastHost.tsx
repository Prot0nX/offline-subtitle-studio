/* Interruptible, hover/focus-pausing accessible Toast stack */
import { useEffect, useRef } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export interface ToastItem {
  id: number;
  message: string;
  kind: "ok" | "err" | "info";
  actionLabel?: string;
  onAction?: () => void;
}

interface ToastRowProps {
  item: ToastItem;
  onDismiss: (id: number) => void;
}

function ToastRow({ item, onDismiss }: ToastRowProps) {
  const timerRef = useRef<number | null>(null);
  const pausedRef = useRef(false);

  const startTimer = () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      if (!pausedRef.current) onDismiss(item.id);
    }, item.actionLabel ? 5500 : 3800);
  };

  useEffect(() => {
    startTimer();
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [item.id]);

  const pause = () => {
    pausedRef.current = true;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  };

  const resume = () => {
    pausedRef.current = false;
    startTimer();
  };

  const borderCls =
    item.kind === "err"
      ? "border-err/60 text-err"
      : item.kind === "ok"
        ? "border-ok/60 text-ink1"
        : "border-linestrong text-ink1";

  return (
    <div
      role="status"
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
      className={`pointer-events-auto flex items-center gap-2.5 rounded-lg border bg-surface px-3.5 py-2.5 text-[13px] font-semibold shadow-popover transition-all duration-200 ${borderCls}`}
    >
      {item.kind === "ok" ? (
        <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" aria-hidden="true" />
      ) : item.kind === "err" ? (
        <AlertCircle className="h-4 w-4 shrink-0 text-err" aria-hidden="true" />
      ) : (
        <Info className="h-4 w-4 shrink-0 text-accenttext" aria-hidden="true" />
      )}
      <span className="max-w-[360px] leading-snug">{item.message}</span>
      {item.actionLabel && item.onAction ? (
        <button
          type="button"
          onClick={() => {
            item.onAction?.();
            onDismiss(item.id);
          }}
          className="pressable ms-1 rounded-md border border-linestrong bg-raised px-2 py-0.5 text-[11.5px] font-bold text-accenttext hover:bg-hover"
        >
          {item.actionLabel}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="بستن اعلان"
        className="pressable ms-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-ink3 hover:bg-raised hover:text-ink1"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

interface ToastHostProps {
  items: ToastItem[];
  onDismiss: (id: number) => void;
}

export function ToastHost({ items, onDismiss }: ToastHostProps) {
  return (
    <div
      role="region"
      aria-label="اعلان‌ها"
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 inset-inline-start-4 z-[90] flex flex-col gap-2"
    >
      {items.map((item) => (
        <ToastRow key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
