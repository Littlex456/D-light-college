import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';

export type ActionButtonVariant =
  | 'primary'
  | 'secondary'
  | 'gold'
  | 'danger'
  | 'success'
  | 'ghost';

export interface ActionButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  loadingLabel?: string;
  icon?: React.ReactNode;
  variant?: ActionButtonVariant;
  size?: 'sm' | 'md';
}

const VARIANT_CLASSES: Record<ActionButtonVariant, string> = {
  primary:
    'bg-[#0F213E] hover:bg-[#19335D] text-[#FAF7F0] border border-transparent',
  secondary:
    'bg-white hover:bg-[#FAF7F0] text-[#0F213E] border border-[#CBD5E1]',
  gold:
    'bg-[#C59B43] hover:bg-[#D6AE57] text-[#0F213E] border border-transparent',
  danger:
    'bg-[#991B1B] hover:bg-[#7F1D1D] text-white border border-transparent',
  success:
    'bg-[#166534] hover:bg-[#14532D] text-white border border-transparent',
  ghost:
    'bg-transparent hover:bg-[#F3EFE6] text-[#0F213E] border border-transparent',
};

const SIZE_CLASSES: Record<'sm' | 'md', string> = {
  sm: 'min-h-[38px] px-3 py-1.5 text-xs',
  md: 'min-h-[42px] px-4 py-2.5 text-sm',
};

export function ActionButton({
  loading = false,
  loadingLabel,
  icon,
  variant = 'primary',
  size = 'md',
  disabled,
  children,
  className = '',
  type = 'button',
  ...rest
}: ActionButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <button
      type={type}
      disabled={isDisabled}
      aria-busy={loading ? 'true' : undefined}
      className={`inline-flex items-center justify-center gap-2 font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
      ) : icon ? (
        <span className="shrink-0 flex items-center" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span>{loading && loadingLabel ? loadingLabel : children}</span>
    </button>
  );
}

export interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  loadingLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmModal({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  loadingLabel = 'Processing...',
  cancelLabel = 'Cancel',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const [internalBusy, setInternalBusy] = useState(false);
  const busy = loading || internalBusy;

  useEffect(() => {
    if (!isOpen) {
      setInternalBusy(false);
      return;
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, busy, onCancel]);

  if (!isOpen) return null;

  async function handleConfirmClick() {
    if (busy) return;
    setInternalBusy(true);
    try {
      await onConfirm();
    } finally {
      setInternalBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B182E]/65 backdrop-blur-xs"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        className="bg-white border border-[#E4DFD5] rounded-lg max-w-md w-full p-6 shadow-xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h3
            id="confirm-modal-title"
            className="font-serif text-xl font-semibold text-[#0F213E]"
          >
            {title}
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close confirmation dialog"
            className="p-1.5 text-[#64748B] hover:text-[#0F213E] rounded-md hover:bg-[#FAF7F0] disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-sm text-[#475569] leading-relaxed">{message}</p>

        <div className="pt-2 flex flex-wrap items-center justify-end gap-3 border-t border-[#E4DFD5]">
          <ActionButton
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </ActionButton>
          <ActionButton
            variant={danger ? 'danger' : 'primary'}
            size="md"
            loading={busy}
            loadingLabel={loadingLabel}
            onClick={handleConfirmClick}
          >
            {confirmLabel}
          </ActionButton>
        </div>
      </div>
    </div>
  );
}

export function useAsyncLock() {
  const locksRef = useRef<Set<string>>(new Set());
  const [busyKeys, setBusyKeys] = useState<string[]>([]);

  const isBusy = useCallback(
    (key?: string) => {
      if (key) return busyKeys.includes(key);
      return busyKeys.length > 0;
    },
    [busyKeys]
  );

  const runWithLock = useCallback(
    async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
      if (locksRef.current.has(key)) {
        return undefined;
      }
      locksRef.current.add(key);
      setBusyKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      try {
        return await fn();
      } finally {
        locksRef.current.delete(key);
        setBusyKeys((prev) => prev.filter((item) => item !== key));
      }
    },
    []
  );

  return { isBusy, runWithLock, busyKeys };
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-[#FAF7F0] border border-dashed border-[#CBD5E1] rounded-lg p-8 text-center space-y-2">
      {icon && (
        <div className="mx-auto w-10 h-10 rounded-full bg-white border border-[#E4DFD5] flex items-center justify-center text-[#8A651D]">
          {icon}
        </div>
      )}
      <p className="font-serif text-lg font-semibold text-[#0F213E]">{title}</p>
      {description && (
        <p className="text-sm text-[#64748B] max-w-md mx-auto leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function StatusBanner({
  type,
  message,
  onDismiss,
}: {
  type: 'success' | 'error' | 'info';
  message: string;
  onDismiss?: () => void;
}) {
  const styles =
    type === 'success'
      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#166534]'
      : type === 'error'
        ? 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
        : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]';

  const Icon =
    type === 'success' ? CheckCircle2 : type === 'error' ? AlertCircle : Info;

  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 p-3.5 rounded-md border text-sm ${styles}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{message}</span>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
