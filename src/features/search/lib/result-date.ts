const ISO_DATE = /^\d{4}-\d{2}-\d{2}/u;

/**
 * Engines give a date as an ISO string or in words. Dates are shown as UTC,
 * so the server and the browser agree on the day.
 */
export function formatResultDate(value: string | undefined, locale: string) {
  const text = value?.trim();

  if (!text) {
    return undefined;
  }

  const date = ISO_DATE.test(text) ? new Date(text) : undefined;

  if (!date || Number.isNaN(date.getTime())) {
    return text;
  }

  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}
