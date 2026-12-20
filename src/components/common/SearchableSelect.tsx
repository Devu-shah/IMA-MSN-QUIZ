import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SearchableSelectProps {
  id: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage?: string;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
  className?: string;
}

export function SearchableSelect({
  id,
  value,
  options,
  onChange,
  placeholder,
  searchPlaceholder,
  emptyMessage = 'No matches found.',
  required = false,
  disabled = false,
  helperText,
  className = '',
}: SearchableSelectProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const filteredOptions = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return options;
    }
    const tokens = trimmed.split(/\s+/).filter(Boolean);
    return options.filter((option) => {
      const lower = option.toLowerCase();
      return tokens.every((token) => lower.includes(token));
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery('');
      const currentIdx = value ? options.indexOf(value) : -1;
      setHighlightedIndex(currentIdx >= 0 ? currentIdx : 0);
      const timer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [open, options, value]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLLIElement>(
      `[data-option-index="${highlightedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [open, highlightedIndex]);

  const handleSelect = (selected: string) => {
    onChange(selected);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (!disabled) setOpen(true);
      }
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length === 0 ? 0 : (prev + 1) % filteredOptions.length
      );
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((prev) =>
        filteredOptions.length === 0
          ? 0
          : (prev - 1 + filteredOptions.length) % filteredOptions.length
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = filteredOptions[highlightedIndex];
      if (chosen !== undefined) {
        handleSelect(chosen);
      }
    }
  };

  const listboxId = `${id}-listbox`;

  return (
    <div ref={containerRef} className={`relative ${open ? 'z-40' : 'z-10'} ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-required={required}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={handleKeyDown}
        className={`flex w-full min-h-[46px] items-center justify-between gap-2 rounded-sm border bg-[#F4F5EF] px-3.5 py-2 text-left text-sm font-medium transition-colors focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#111B20] ${
          open
            ? 'border-[#0F766E] dark:border-[#66D6CB]'
            : 'border-[#111B20]/20 hover:border-[#111B20]/40 dark:border-[#75838A]/45 dark:hover:border-[#75838A]/75'
        } ${
          value
            ? 'text-[#111B20] dark:text-[#E8E8DE]'
            : 'text-[#5A6870] dark:text-[#93A0A6]'
        }`}
      >
        <span className="truncate">{value || placeholder}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#5A6870] transition-transform duration-150 dark:text-[#93A0A6] ${
            open ? 'rotate-180 text-[#0F766E] dark:text-[#66D6CB]' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1.5 overflow-hidden rounded-sm border border-[#111B20]/25 bg-white shadow-xl dark:border-[#75838A]/60 dark:bg-[#172329]"
          onKeyDown={handleKeyDown}
        >
          <div className="border-b border-[#111B20]/15 bg-[#EAECE4] p-2 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
            <div className="relative flex items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#5A6870] dark:text-[#93A0A6]"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                aria-label={searchPlaceholder}
                autoComplete="off"
                className="w-full min-h-[38px] rounded-sm border border-[#111B20]/15 bg-white pl-8 pr-8 text-sm font-medium text-[#111B20] placeholder-[#5A6870] focus:border-[#0F766E] focus:outline-none dark:border-[#75838A]/45 dark:bg-[#111B20] dark:text-[#E8E8DE] dark:placeholder-[#93A0A6] dark:focus:border-[#66D6CB]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-2 rounded-sm p-1 text-[#5A6870] hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:text-[#E8E8DE]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            {helperText && (
              <p className="mt-1.5 px-0.5 text-[11px] font-medium text-[#5A6870] dark:text-[#93A0A6]">
                {helperText}
              </p>
            )}
          </div>

          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            className="max-h-60 overflow-y-auto overscroll-contain py-1"
          >
            {filteredOptions.length === 0 ? (
              <li className="px-3.5 py-3 text-xs font-medium text-[#5A6870] dark:text-[#93A0A6]">
                {emptyMessage}
              </li>
            ) : (
              filteredOptions.map((option, index) => {
                const isSelected = option === value;
                const isHighlighted = index === highlightedIndex;
                return (
                  <li
                    key={option}
                    data-option-index={index}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelect(option);
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-sm leading-snug transition-colors ${
                      isSelected
                        ? 'bg-[#B9D96B]/25 font-semibold text-[#111B20] dark:bg-[#B9D96B]/18 dark:text-[#E8E8DE]'
                        : isHighlighted
                          ? 'bg-[#F4F5EF] font-medium text-[#111B20] dark:bg-[#111B20] dark:text-[#E8E8DE]'
                          : 'font-medium text-[#111B20]/90 dark:text-[#E8E8DE]/90'
                    }`}
                  >
                    <span>{option}</span>
                    {isSelected && (
                      <Check
                        className="h-4 w-4 shrink-0 text-[#3F6212] dark:text-[#B9D96B]"
                        aria-hidden="true"
                      />
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
