"use client";

import type { ReactNode } from "react";

interface Props {
  id: string;
  title: string;
  subtitle?: string;
  /** Tailwind bg class for the identity dot, e.g. "bg-emerald-500" */
  dotClass: string;
  open: boolean;
  onToggle: () => void;
  openLabel: string;
  closeLabel: string;
  /** Remove inner padding (for content that manages its own, e.g. index charts) */
  flush?: boolean;
  children: ReactNode;
}

/**
 * Collapsible dashboard section. The whole header is one real <button>
 * (keyboard + screen reader friendly, aria-expanded), instead of a clickable
 * <div> wrapping a second, non-functional button.
 */
export function CollapsibleSection({
  id,
  title,
  subtitle,
  dotClass,
  open,
  onToggle,
  openLabel,
  closeLabel,
  flush = false,
  children,
}: Props) {
  const panelId = `${id}-panel`;

  return (
    <section
      id={id}
      className="scroll-mt-20 bg-gray-50 dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 overflow-hidden shadow-sm w-full"
    >
      <h2>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="group w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left select-none hover:bg-gray-100 dark:hover:bg-gray-800/60 transition-colors"
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dotClass}`} aria-hidden />
            <span className="min-w-0">
              <span className="block text-sm sm:text-base font-bold text-gray-800 dark:text-gray-100 truncate">
                {title}
              </span>
              {subtitle && (
                <span className="block text-[11px] sm:text-xs font-normal text-gray-500 dark:text-gray-400 truncate">
                  {subtitle}
                </span>
              )}
            </span>
          </span>

          <span className="flex shrink-0 items-center gap-1 text-xs text-gray-600 dark:text-gray-300 bg-white dark:bg-gray-800 px-2.5 py-1 rounded-md border border-gray-200 dark:border-gray-700 shadow-sm group-hover:border-gray-300 dark:group-hover:border-gray-600">
            <span>{open ? closeLabel : openLabel}</span>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              className={`h-4 w-4 transition-transform duration-200 ${open ? "rotate-180" : ""}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              aria-hidden
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </span>
        </button>
      </h2>

      {open && (
        <div
          id={panelId}
          className={`border-t border-gray-200 dark:border-gray-800 ${flush ? "" : "p-3 sm:p-4"}`}
        >
          {children}
        </div>
      )}
    </section>
  );
}
