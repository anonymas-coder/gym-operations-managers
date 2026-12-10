export function formatCurrencyCents(
  amountCents: number,
  currency = 'USD',
  locale = 'en-US'
): string {
  const safeCents = Number.isFinite(amountCents) ? amountCents : 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeCents / 100);
  } catch {
    return `$${(safeCents / 100).toFixed(2)}`;
  }
}

export function formatCurrencyAmount(
  amount: number,
  currency = 'USD',
  locale = 'en-US'
): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safeAmount);
  } catch {
    return `$${safeAmount.toFixed(2)}`;
  }
}

export function formatIsoDate(isoString: string | null | undefined): string {
  if (!isoString) {
    return '—';
  }
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(isoString)
    ? `${isoString}T00:00:00`
    : isoString;
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatDeltaPercent(current: number, previous: number): string {
  if (previous === 0) {
    return current === 0 ? '0.0%' : '+100.0%';
  }
  const delta = ((current - previous) / Math.abs(previous)) * 100;
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}%`;
}

export function slugifyName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
