import React from 'react';

interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="border border-dashed border-[#111B20]/25 bg-white px-6 py-12 text-center dark:border-[#75838A]/35 dark:bg-[#172329]">
      <h3 className="type-card-title text-[#111B20] dark:text-[#E8E8DE]">
        {title}
      </h3>
      <p className="mx-auto mt-2 max-w-md type-body text-[#5A6870] dark:text-[#93A0A6]">
        {description}
      </p>
      {actionLabel && onAction && (
        <div className="mt-6">
          <button
            type="button"
            onClick={onAction}
            className="inline-flex min-h-[44px] items-center justify-center rounded-sm bg-[#B9D96B] px-6 py-2.5 text-sm font-bold text-[#111B20] hover:bg-[#66D6CB] transition-colors"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}
