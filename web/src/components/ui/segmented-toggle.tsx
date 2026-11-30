import * as React from "react";
import { cn } from "@/lib/utils";

// Brand color tokens are bridged through multi-hop var() chains that
// `@theme inline` can't resolve into bg-*/border-* utilities, so we use
// arbitrary-value utilities (bg-[var(--…)]) here — same approach as Pill.

type Option<T extends string> = { value: T; label: React.ReactNode };

export function SegmentedToggle<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly Option<T>[];
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "finance-segmented inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-[var(--fl-line)] bg-[var(--fl-frame)] p-1",
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            data-active={active}
            onClick={() => onChange(o.value)}
            className="finance-segment rounded-md border border-transparent px-3 py-1.5 text-xs font-semibold text-[var(--fl-muted)]"
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
