import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";

export interface ArchivalSelectOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export interface ArchivalSelectProps {
  id?: string;
  ariaLabel: string;
  label?: string;
  value: string;
  options: readonly ArchivalSelectOption[];
  onChange: (value: string) => void;
  align?: "left" | "right";
  menuMinWidthClass?: string;
  disabled?: boolean;
  variant?: "box" | "inline";
}

const ARCHIVAL_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function ArchivalSelect({
  id,
  ariaLabel,
  label,
  value,
  options,
  onChange,
  align = "left",
  menuMinWidthClass = "min-w-full",
  disabled = false,
  variant = "box",
}: ArchivalSelectProps) {
  const [open, setOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();

  const generatedId = useId();
  const triggerId = id ?? `${generatedId}-trigger`;
  const listboxId = `${generatedId}-listbox`;
  const labelId = `${generatedId}-label`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedOption =
    options.find((opt) => opt.value === value) ?? options[0];

  const getEnabledIndices = () =>
    options
      .map((opt, idx) => (opt.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);

  useEffect(() => {
    if (!open) return;

    const enabledIndices = options
      .map((opt, idx) => (opt.disabled ? -1 : idx))
      .filter((idx) => idx >= 0);
    const selectedIdx = options.findIndex(
      (opt) => opt.value === value && !opt.disabled
    );
    const initialIdx = selectedIdx >= 0 ? selectedIdx : (enabledIndices[0] ?? 0);
    optionRefs.current[initialIdx]?.focus();

    const onPointerDown = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node | null)
      ) {
        setOpen(false);
      }
    };

    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onWindowKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onWindowKeyDown);
    };
  }, [open, options, value]);

  const handleSelect = (opt: ArchivalSelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleListboxKeyDown = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const handleOptionKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    opt: ArchivalSelectOption
  ) => {
    const enabledIndices = getEnabledIndices();
    if (enabledIndices.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      const pos = enabledIndices.indexOf(index);
      const nextIdx =
        enabledIndices[(pos + 1) % enabledIndices.length] ?? index;
      optionRefs.current[nextIdx]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      const pos = enabledIndices.indexOf(index);
      const prevIdx =
        enabledIndices[
          (pos - 1 + enabledIndices.length) % enabledIndices.length
        ] ?? index;
      optionRefs.current[prevIdx]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      const firstIdx = enabledIndices[0];
      if (firstIdx !== undefined) optionRefs.current[firstIdx]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      const lastIdx = enabledIndices[enabledIndices.length - 1];
      if (lastIdx !== undefined) optionRefs.current[lastIdx]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      handleSelect(opt);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const triggerClasses =
    variant === "inline"
      ? "inline-flex min-h-11 items-center gap-1.5 bg-transparent font-mono text-xs font-medium text-ink disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-cobalt focus-visible:outline-offset-2 lg:min-h-8"
      : "inline-flex min-h-11 w-full items-center justify-between gap-2 border border-rules bg-paper-alt px-3 py-1.5 text-left font-mono text-xs font-medium text-ink transition-colors hover:border-ink disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-cobalt focus-visible:outline-offset-2 md:min-h-9";

  return (
    <div ref={containerRef} className="relative">
      {label ? (
        <label
          id={labelId}
          htmlFor={triggerId}
          className="mb-1 block font-mono text-xs uppercase tracking-wider text-graphite"
        >
          {label}
        </label>
      ) : null}

      <button
        id={triggerId}
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={ariaLabel}
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
        className={triggerClasses}
      >
        <span className="truncate">{selectedOption?.label ?? value}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-graphite transition-transform ${
            open ? "rotate-180" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.ul
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            initial={
              shouldReduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: -4 }
            }
            animate={{ opacity: 1, y: 0 }}
            exit={
              shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }
            }
            transition={{
              duration: shouldReduceMotion ? 0.01 : 0.14,
              ease: ARCHIVAL_EASE,
            }}
            onKeyDown={handleListboxKeyDown}
            className={`absolute top-full z-40 mt-1 border border-ink bg-paper p-0 ${menuMinWidthClass} ${
              align === "right" ? "right-0" : "left-0"
            }`}
          >
            {options.map((opt, index) => {
              const isSelected = opt.value === value;
              return (
                <li key={opt.value} role="none">
                  <button
                    ref={(el) => {
                      optionRefs.current[index] = el;
                    }}
                    type="button"
                    role="option"
                    aria-label={opt.label}
                    aria-selected={isSelected}
                    aria-disabled={opt.disabled ?? false}
                    disabled={opt.disabled}
                    onClick={() => handleSelect(opt)}
                    onKeyDown={(e) => handleOptionKeyDown(e, index, opt)}
                    className={`flex min-h-11 w-full items-center justify-between gap-3 border-l-2 px-3 py-2 text-left font-mono text-xs transition-colors md:min-h-9 ${
                      index > 0 ? "border-t border-t-rules" : ""
                    } ${
                      opt.disabled
                        ? "cursor-not-allowed border-l-transparent text-graphite opacity-60"
                        : isSelected
                          ? "border-l-ink bg-ink text-paper"
                          : "border-l-transparent text-ink hover:border-l-cobalt hover:bg-paper-alt"
                    }`}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{opt.label}</span>
                      {opt.description ? (
                        <span
                          className={`mt-0.5 whitespace-normal font-sans text-xs ${
                            isSelected ? "text-paper/80" : "text-graphite"
                          }`}
                        >
                          {opt.description}
                        </span>
                      ) : null}
                    </span>
                    {isSelected ? (
                      <Check
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
