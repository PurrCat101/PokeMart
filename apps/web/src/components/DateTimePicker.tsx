"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Button, cx } from "./ui";

// Date and time picker for back office forms. The value is a Bangkok wall-clock string "YYYY-MM-DDTHH:mm" with no zone,
// the same shape as <input type="datetime-local">, so callers keep appending "+07:00". Nothing changes until the user
// presses Apply; Cancel, Escape or a click outside throws the draft away.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const VALUE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const TYPED = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/;

type Parts = { y: number; m: number; d: number; h: number; mi: number };

const pad = (n: number, size = 2) => String(n).padStart(size, "0");
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function toParts(match: RegExpMatchArray | null): Parts | null {
  if (!match) return null;
  const [y, m, d, h, mi] = match.slice(1).map(Number);
  if (m < 1 || m > 12 || d < 1 || d > daysIn(y, m) || h > 23 || mi > 59) return null;
  return { y, m, d, h, mi };
}

export function parseValue(value: string): Parts | null {
  return toParts(VALUE.exec(value));
}

const toValue = (p: Parts) => `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
const toTyped = (p: Parts) => `${pad(p.y, 4)}-${pad(p.m)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}`;

/** Readable form of a stored value, for the trigger button and for lists. */
export function formatValue(value: string): string {
  const p = parseValue(value);
  return p ? `${p.d} ${MONTHS[p.m - 1].slice(0, 3)} ${p.y}, ${pad(p.h)}:${pad(p.mi)}` : "";
}

function bangkokNow(): Parts {
  const t = new Date(Date.now() + 7 * 3600_000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes() };
}

export function DateTimePicker({
  label,
  value,
  onChange,
  testId,
  error,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  testId: string;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Parts>(() => parseValue(value) ?? bangkokNow());
  const [view, setView] = useState({ y: draft.y, m: draft.m });
  const [typed, setTyped] = useState("");
  const [typedBad, setTypedBad] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const labelId = useId();
  const errorId = useId();

  const openPicker = () => {
    const start = parseValue(value) ?? bangkokNow();
    setDraft(start);
    setView({ y: start.y, m: start.m });
    setTyped(toTyped(start));
    setTypedBad(false);
    setOpen(true);
  };
  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };
  const apply = () => {
    onChange(toValue(draft));
    close();
  };
  const update = (next: Parts) => {
    setDraft(next);
    setTyped(toTyped(next));
    setTypedBad(false);
  };

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    return () => document.removeEventListener("mousedown", outside);
  }, [open]);

  const shiftMonth = (by: number) =>
    setView(({ y, m }) => {
      const index = y * 12 + (m - 1) + by;
      return { y: Math.floor(index / 12), m: (index % 12) + 1 };
    });

  const lead = (new Date(Date.UTC(view.y, view.m - 1, 1)).getUTCDay() + 6) % 7;
  const cells: Array<number | null> = [...Array(lead).fill(null), ...Array.from({ length: daysIn(view.y, view.m) }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const today = bangkokNow();
  const chosen = parseValue(value);

  return (
    <div ref={rootRef} className="relative" data-testid={testId}>
      <span id={labelId} className="block text-sm">
        {label}
      </span>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${testId}-value`}
        aria-describedby={error ? errorId : undefined}
        onClick={() => (open ? close() : openPicker())}
        data-testid={`${testId}-trigger`}
        className={cx(
          "mt-1 flex min-h-10 w-full items-center justify-between gap-2 rounded-md border bg-surface px-3 py-2 text-left text-sm",
          error ? "border-danger" : "border-line",
        )}
      >
        <span id={`${testId}-value`} data-testid={`${testId}-value`} className={cx("font-mono tabular-nums", !value && "font-sans text-fg-muted")}>
          {value ? formatValue(value) : "Choose date and time"}
        </span>
        <span aria-hidden="true" className="text-fg-muted">
          ▾
        </span>
      </button>
      {error && (
        <p id={errorId} className="mt-1 text-xs text-danger">
          {error}
        </p>
      )}

      {open && (
        <div
          role="dialog"
          aria-label={label}
          data-testid={`${testId}-popover`}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              close();
            }
          }}
          className="absolute left-0 z-40 mt-2 w-[19.5rem] max-w-[calc(100vw-2rem)] space-y-3 rounded-lg border border-line bg-surface p-4 shadow-lg"
        >
          <div className="flex items-center justify-between">
            <Button variant="ghost" size="sm" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
              ‹
            </Button>
            <p className="text-sm font-semibold" aria-live="polite">
              {MONTHS[view.m - 1]} <span className="font-mono tabular-nums">{view.y}</span>
            </p>
            <Button variant="ghost" size="sm" aria-label="Next month" onClick={() => shiftMonth(1)}>
              ›
            </Button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs text-fg-muted" aria-hidden="true">
            {WEEKDAYS.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1" role="group" aria-label={`${MONTHS[view.m - 1]} ${view.y}`}>
            {cells.map((day, index) =>
              day === null ? (
                <span key={`blank-${index}`} />
              ) : (
                <button
                  key={day}
                  type="button"
                  aria-label={`${day} ${MONTHS[view.m - 1]} ${view.y}`}
                  aria-pressed={draft.y === view.y && draft.m === view.m && draft.d === day}
                  onClick={() => update({ ...draft, y: view.y, m: view.m, d: day })}
                  className={cx(
                    "h-9 rounded-md font-mono text-sm tabular-nums hover:bg-surface-2",
                    today.y === view.y && today.m === view.m && today.d === day && "border border-line-strong",
                    chosen && chosen.y === view.y && chosen.m === view.m && chosen.d === day && "font-bold underline",
                    draft.y === view.y && draft.m === view.m && draft.d === day && "bg-brand text-brand-fg hover:bg-brand-hover",
                  )}
                >
                  {day}
                </button>
              ),
            )}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-fg-muted">
              Hour
              <select
                value={draft.h}
                onChange={(event) => update({ ...draft, h: Number(event.target.value) })}
                className="mt-1 block min-h-9 rounded-md border border-line bg-surface px-2 font-mono text-sm text-fg tabular-nums"
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {pad(h)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-fg-muted">
              Minute
              <select
                value={draft.mi}
                onChange={(event) => update({ ...draft, mi: Number(event.target.value) })}
                className="mt-1 block min-h-9 rounded-md border border-line bg-surface px-2 font-mono text-sm text-fg tabular-nums"
              >
                {Array.from({ length: 60 }, (_, m) => (
                  <option key={m} value={m}>
                    {pad(m)}
                  </option>
                ))}
              </select>
            </label>
            <Button size="sm" onClick={() => update({ ...draft, h: 0, mi: 0 })}>
              00:00
            </Button>
            <Button size="sm" onClick={() => update({ ...draft, h: 23, mi: 59 })}>
              23:59
            </Button>
          </div>

          <label className="block text-xs text-fg-muted">
            Type it (YYYY-MM-DD HH:mm, Bangkok)
            <input
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
                const parsed = toParts(TYPED.exec(event.target.value.trim()));
                if (parsed) {
                  setDraft(parsed);
                  setView({ y: parsed.y, m: parsed.m });
                  setTypedBad(false);
                } else {
                  setTypedBad(true);
                }
              }}
              onKeyDown={(event) => {
                // Enter applies the picker, never the campaign form behind it.
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!typedBad) apply();
                }
              }}
              aria-label={`${label} typed value`}
              aria-invalid={typedBad}
              className={cx(
                "mt-1 block w-full rounded-md border bg-surface px-3 py-2 font-mono text-sm text-fg tabular-nums",
                typedBad ? "border-danger" : "border-line",
              )}
            />
            {typedBad && <span className="mt-1 block text-danger">Use the form 2027-01-31 18:30.</span>}
          </label>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button size="sm" onClick={() => close()} data-testid={`${testId}-cancel`}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={apply} disabled={typedBad} data-testid={`${testId}-apply`}>
              Apply
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
