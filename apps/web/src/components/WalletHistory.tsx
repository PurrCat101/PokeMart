"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { Alert, Button, money, Skeleton } from "./ui";

type Page = Awaited<ReturnType<typeof api.transactions>>;

function Entries({ filter, hidden }: { filter: string; hidden: boolean }) {
  const [page, setPage] = useState<Page | null>(null);
  const [failure, setFailure] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(filter);
    if (cursor) params.set("cursor", cursor);
    api.transactions(params).then(result => {
      if (active) setPage(old => ({...result, items: [...(old?.items ?? []), ...result.items]}));
    }).catch(error => {
      if (active) setFailure(error instanceof ApiError ? error.code : "NETWORK_ERROR");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [filter, cursor, attempt]);

  return <>
    {!page?.items.length && !loading && !failure && <p>No transactions in this period.</p>}
    <ul className="divide-y divide-line" data-testid="ledger-entries">
      {page?.items.map(item => <li key={item.entryId} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
        <div>
          <strong>{item.kind.replaceAll("_", " ")}</strong>
          <p className="text-fg-muted">{new Date(item.occurredAt).toLocaleString()}</p>
          {item.kind !== "OPENING" && <p className="break-all font-mono text-xs">{item.referenceId}</p>}
        </div>
        <div className="text-right font-mono tabular-nums">
          <strong>{hidden ? "••••" : (item.delta > 0 ? "+" : "") + money(item.delta)}</strong>
          <p className="text-fg-muted">Balance {hidden ? "••••" : money(item.balanceAfter)}</p>
        </div>
      </li>)}
    </ul>
    {loading && <Skeleton className="h-12 w-full" />}
    {failure && <Alert tone="danger" title="Transactions unavailable">{failure}</Alert>}
    {!loading && (failure || page?.nextCursor) && <Button variant="secondary" onClick={() => {
      setLoading(true);
      if (failure) { setFailure(""); setAttempt(n => n+1); }
      else setCursor(page?.nextCursor ?? null);
    }}>{failure ? "Retry" : "Load more"}</Button>}
  </>;
}

export function WalletHistory({ hidden }: { hidden: boolean }) {
  const [filter, setFilter] = useState("");
  return <>
    <form className="mb-4 flex flex-wrap items-end gap-3 text-sm" onSubmit={e => {
      e.preventDefault();
      const data = new FormData(e.currentTarget);
      const params = new URLSearchParams();
      for (const key of ["kind", "from", "to"]) {
        const value = String(data.get(key));
        if (!value) continue;
        if (key === "kind") params.set(key, value);
        else {
          const date = new Date(value + "T00:00:00");
          if (key === "to") date.setDate(date.getDate()+1);
          params.set(key, date.toISOString());
        }
      }
      setFilter(params.toString());
    }}>
      <label>Type<select className="block rounded-md border border-line bg-surface p-2" name="kind">
        <option value="">All</option>
        {["OPENING","TOP_UP","PURCHASE","CHECKOUT","REFUND"].map(kind => <option key={kind} value={kind}>{kind.replaceAll("_"," ")}</option>)}
      </select></label>
      {["From","To"].map(name => <label key={name}>{name}<input type="date" name={name.toLowerCase()} className="block rounded-md border border-line bg-surface p-2" /></label>)}
      <Button type="submit" variant="secondary">Filter</Button>
    </form>
    <Entries key={filter} filter={filter} hidden={hidden} />
  </>;
}
