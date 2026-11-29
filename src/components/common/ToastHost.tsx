import React from 'react';
import { X } from 'lucide-react';
import { useAppStore, useT } from '../../store/useAppStore';

export const ToastHost: React.FC = () => {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const { t } = useT();

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-20 md:bottom-6 inset-x-0 z-50 flex flex-col items-center gap-2 px-4 pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto max-w-md w-full bg-[#3B2A20] text-[#FBF4E6] rounded-card px-4 py-3 shadow-float flex items-center justify-between gap-3 text-sm"
        >
          <span>{toast.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            {toast.onUndo && (
              <button
                type="button"
                onClick={() => {
                  toast.onUndo?.();
                  dismissToast(toast.id);
                }}
                className="text-accent font-semibold hover:underline px-2 py-1 min-h-[36px]"
              >
                {toast.undoLabel || t.translate.undo}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="opacity-70 hover:opacity-100 p-1"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
