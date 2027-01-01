/* Accessible Radix AlertDialog replacing all native window.confirm() calls */
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { AlertTriangle } from "lucide-react";

export interface ConfirmRequest {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}

interface ConfirmDialogProps {
  request: ConfirmRequest | null;
  onClose: () => void;
}

export function ConfirmDialog({ request, onClose }: ConfirmDialogProps) {
  return (
    <AlertDialog.Root open={Boolean(request)} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="overlay-backdrop z-[70]" />
        <AlertDialog.Content className="modal-content" dir="rtl">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                request?.destructive
                  ? "border-err/35 bg-errsoft text-err"
                  : "border-warn/35 bg-warnsoft text-warn"
              }`}
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <AlertDialog.Title className="text-[15px] font-extrabold text-ink1">
                {request?.title || "تأیید عملیات"}
              </AlertDialog.Title>
              <AlertDialog.Description className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-ink2">
                {request?.description || ""}
              </AlertDialog.Description>
            </div>
          </div>

          <div className="mt-5 flex items-center justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <button
                type="button"
                className="pressable rounded-lg border border-linestrong bg-raised px-3.5 py-2 text-[13px] font-semibold text-ink1 hover:bg-hover"
              >
                {request?.cancelLabel || "انصراف"}
              </button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <button
                type="button"
                onClick={() => {
                  const fn = request?.onConfirm;
                  onClose();
                  void fn?.();
                }}
                className={`pressable rounded-lg border px-3.5 py-2 text-[13px] font-bold ${
                  request?.destructive
                    ? "border-err/45 bg-err text-white hover:opacity-90"
                    : "border-transparent bg-accent text-accentink hover:bg-accenthover"
                }`}
              >
                {request?.confirmLabel || "تأیید"}
              </button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
