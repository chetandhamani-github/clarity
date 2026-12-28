'use client';

export interface ToastState {
  message: string;
  type: 'success' | 'error';
}

interface ToastProps {
  toast: ToastState | null;
}

export function Toast({ toast }: ToastProps) {
  if (!toast) {
    return null;
  }

  const isError = toast.type === 'error';
  return (
    <div className="fixed bottom-5 right-5 z-50 pointer-events-none">
      <div
        role={isError ? 'alert' : 'status'}
        className={`px-4 py-3 rounded-xl border shadow-2xl text-xs font-medium flex items-center gap-2 ${
          isError
            ? 'bg-danger-container border-danger/40 text-red-200'
            : 'bg-surface-elevated border-border text-foreground'
        }`}
      >
        <span
          className={`w-2 h-2 rounded-full ${isError ? 'bg-danger' : 'bg-success'}`}
          aria-hidden="true"
        />
        <span>{toast.message}</span>
      </div>
    </div>
  );
}
