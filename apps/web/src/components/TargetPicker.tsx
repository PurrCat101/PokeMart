"use client";

import React, { useEffect, useId, useState } from "react";
import { request } from "../lib/api";
import { cx } from "./ui";

// Multi-select for promotion targets (specs/18-back-office.md). Type to search, pick as many as you like: they are
// joined with OR. "Include" means a line is discounted if it matches ANY chip, and "Exclude" removes a line if it matches
// ANY chip. The options come from GET /api/admin/catalog-options, which only offers targets the pricing code understands.

type Option = { value: string; label: string; group: string };

/** A readable name for a stored target when we have no label for it (for example a draft that was opened for editing). */
export function describeTarget(value: string): string {
  if (value === "all") return "Everything";
  if (value === "pokemon") return "All Pokémon";
  if (value === "item") return "All items";
  const [kind, key] = value.split(":");
  if (kind === "pokemon") return `Pokémon #${key}`;
  if (kind === "item") return `Item #${key}`;
  if (kind === "type") return `Pokémon type: ${key}`;
  if (kind === "category") return `Item category: ${key}`;
  return value;
}

export function TargetPicker({
  label,
  hint,
  value,
  onChange,
  testId,
}: {
  label: string;
  hint?: string;
  value: string[];
  onChange: (next: string[]) => void;
  testId: string;
}) {
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  // Names of targets picked or suggested in this session, so chips read well. Others fall back to describeTarget.
  const [labels, setLabels] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    let current = true;
    const timer = setTimeout(() => {
      request<{ items: Option[] }>(`/api/admin/catalog-options?q=${encodeURIComponent(query.trim())}`)
        .then((result) => {
          if (!current) return;
          setLabels((known) => ({ ...known, ...Object.fromEntries(result.items.map((option) => [option.value, option.label])) }));
          setOptions(result.items.filter((option) => !value.includes(option.value)));
          setFailed(false);
          setActive(0);
        })
        .catch(() => current && setFailed(true));
    }, query ? 200 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query, open, value]);

  const add = (option: Option) => {
    setLabels((known) => ({ ...known, [option.value]: option.label }));
    onChange([...value, option.value]);
    setQuery("");
    setActive(0);
    // Close the list so it does not cover the fields below. Typing again, or ArrowDown, opens it.
    setOpen(false);
  };
  const remove = (target: string) => onChange(value.filter((v) => v !== target));

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, options.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      // Never submit the campaign form from here: Enter picks the highlighted suggestion.
      event.preventDefault();
      if (open && options[active]) add(options[active]);
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Backspace" && !query && value.length) {
      remove(value[value.length - 1]);
    }
  };

  return (
    <div className="relative space-y-1" data-testid={testId}>
      <label htmlFor={inputId} className="block">
        {label}
      </label>
      <div
        className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-1.5 text-sm"
        onClick={() => document.getElementById(inputId)?.focus()}
      >
        {value.map((target) => (
          <span
            key={target}
            data-testid={`${testId}-chip`}
            data-value={target}
            className="inline-flex items-center gap-1 rounded bg-surface-2 px-2 py-0.5"
          >
            {labels[target] ?? describeTarget(target)}
            <button
              type="button"
              aria-label={`Remove ${labels[target] ?? describeTarget(target)}`}
              onClick={(event) => {
                event.stopPropagation();
                remove(target);
              }}
              className="text-fg-muted hover:text-fg"
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={inputId}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={query}
          placeholder={value.length ? "" : "Search by name, id, type or category"}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          className="min-w-32 flex-1 bg-transparent py-0.5 outline-none"
        />
      </div>
      {hint && <p className="text-xs text-fg-muted">{hint}</p>}
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute left-0 right-0 z-30 max-h-64 overflow-y-auto rounded-md border border-line bg-surface py-1 shadow-lg"
        >
          {failed && <li className="px-3 py-2 text-fg-muted">Could not load suggestions.</li>}
          {!failed && !options.length && <li className="px-3 py-2 text-fg-muted">No matches.</li>}
          {options.map((option, index) => {
            const heading = option.group !== options[index - 1]?.group ? option.group : null;
            return (
              <React.Fragment key={option.value}>
                {heading && <li role="presentation" className="px-3 pt-2 text-xs font-semibold text-fg-muted">{heading}</li>}
                <li
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  data-value={option.value}
                  // mouseDown, not click: the input must not lose focus (and close the list) before the pick lands.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    add(option);
                  }}
                  onMouseEnter={() => setActive(index)}
                  className={cx("cursor-pointer px-3 py-1.5", index === active && "bg-surface-2")}
                >
                  {option.label}
                </li>
              </React.Fragment>
            );
          })}
        </ul>
      )}
    </div>
  );
}
