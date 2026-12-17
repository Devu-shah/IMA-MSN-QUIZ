import React from 'react';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="border border-dashed border-[#75838A]/35 bg-[#172329] px-6 py-12 text-center">
      <h3 className="font-display text-xl font-bold tracking-wide text-[#E8E8DE] uppercase">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-[#75838A]">{description}</p>
      {actionLabel && onAction && (
        <div className="mt-5">
          <button
            type="button"
            onClick={onAction}
            className="inline-flex min-h-[44px] items-center justify-center bg-[#B9D96B] px-5 py-2 text-xs font-bold tracking-[0.12em] uppercase text-[#111B20] hover:bg-[#66D6CB] transition-colors"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}
