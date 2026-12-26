import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface CollapsibleSectionProps {
  title: string;
  summary?: string;
  badgeText?: string;
  icon?: React.ReactNode;
  defaultOpen?: boolean;
  open?: boolean;
  onToggle?: (nextOpen: boolean) => void;
  className?: string;
  children: React.ReactNode;
}

export function CollapsibleSection({
  title,
  summary,
  badgeText,
  icon,
  defaultOpen = false,
  open: controlledOpen,
  onToggle,
  className = '',
  children,
}: CollapsibleSectionProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;

  const handleToggle = () => {
    const next = !isOpen;
    if (controlledOpen === undefined) {
      setInternalOpen(next);
    }
    onToggle?.(next);
  };

  return (
    <section
      className={`bg-white border border-[#E2E8F0] rounded-xl overflow-hidden ${className}`}
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={isOpen}
        className="w-full min-h-[48px] px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] transition-colors"
      >
        <div className="min-w-0 flex items-center gap-2.5">
          {icon && <span className="shrink-0 text-[#475569]">{icon}</span>}
          <div className="min-w-0">
            <div className="text-xs sm:text-[13px] font-semibold text-[#0F172A] truncate">
              {title}
            </div>
            {summary && (
              <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                {summary}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {badgeText && (
            <span className="text-[11px] font-mono tabular-nums text-[#475569]">
              {badgeText}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-[#64748B] transition-transform duration-150 ${
              isOpen ? 'rotate-180' : ''
            }`}
          />
        </div>
      </button>

      {isOpen && (
        <div className="border-t border-[#E2E8F0] p-4 sm:p-5 space-y-4">
          {children}
        </div>
      )}
    </section>
  );
}
