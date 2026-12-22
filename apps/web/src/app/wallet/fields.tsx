import { cx } from '../../components/ui';
import type { PaymentMethod } from '../../types/api';
export function brandName(brand: string): string {
  return brand.charAt(0).toUpperCase() + brand.slice(1);
}

export function cardLabel(method: PaymentMethod): string {
  return `${brandName(method.brand)} •••• ${method.last4}`;
}

export function Card({
  title,
  children,
  id,
  ...rest
}: { title: string; children: React.ReactNode; id?: string } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section id={id} className="scroll-mt-24 rounded-lg border border-line bg-surface" {...rest}>
      <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-xs text-fg-muted">{label}</span>
      <div className="mt-1">{children}</div>
      {error && <span className="mt-1 block text-xs text-danger">{error}</span>}
    </label>
  );
}

export const inputClass = (invalid: boolean) =>
  cx(
    'block w-full rounded-md border bg-surface px-3 py-2 font-mono text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brand',
    invalid ? 'border-danger' : 'border-line',
  );
