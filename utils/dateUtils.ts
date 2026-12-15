export function parseLocalDate(value?: Date | string | null): Date | null {
  if (!value || value === 'N/A') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const raw = String(value).trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})(?:$|T00:00:00(?:\.000)?(?:Z|[+-]\d{2}:?\d{2})?$)/.exec(raw);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]) - 1;
    const day = Number(dateOnlyMatch[3]);
    const date = new Date(year, month, day);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatLocalDate(
  value?: Date | string | null,
  fallback = '',
  locales?: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions
): string {
  if (!value || value === 'N/A') return fallback;
  const date = parseLocalDate(value);
  if (!date) return String(value);
  return date.toLocaleDateString(locales, options);
}
