import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ResponsiveSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  ariaLabel?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  onSubmit?: (e: React.FormEvent<HTMLFormElement>) => void;
}

export function ResponsiveSheet({
  open,
  onClose,
  title,
  subtitle,
  ariaLabel,
  maxWidthClass = 'sm:max-w-md',
  children,
  footer,
  onSubmit,
}: ResponsiveSheetProps) {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const panelClass = `w-full ${maxWidthClass} bg-white border border-[#E2E8F0] rounded-t-2xl sm:rounded-2xl shadow-xl flex flex-col max-h-[88dvh] sm:max-h-[85vh] overflow-hidden text-xs transition-transform duration-150`;

  const innerContent = (
    <>
      <div className="pt-2.5 px-4 sm:px-5 pb-3 border-b border-[#E2E8F0] shrink-0">
        <div className="w-10 h-1 rounded-full bg-[#CBD5E1] mx-auto mb-2.5 sm:hidden" />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-semibold text-[#0F172A] leading-snug">
              {title}
            </h2>
            {subtitle && (
              <p className="text-[11px] text-[#64748B] mt-0.5 leading-snug">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="min-h-[40px] min-w-[40px] -mr-2 -mt-1 flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
        {children}
      </div>

      {footer && (
        <div className="px-4 sm:px-5 py-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:pb-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC]/90 shrink-0">
          {footer}
        </div>
      )}
    </>
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel || title}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:p-4"
    >
      {onSubmit ? (
        <form
          onSubmit={onSubmit}
          onClick={(e) => e.stopPropagation()}
          className={panelClass}
        >
          {innerContent}
        </form>
      ) : (
        <div onClick={(e) => e.stopPropagation()} className={panelClass}>
          {innerContent}
        </div>
      )}
    </div>
  );
}
