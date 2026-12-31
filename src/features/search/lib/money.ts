/** Two decimals, or more where the first two would only be zeros. */
export function formatMoney(value: number, locale: string) {
  return new Intl.NumberFormat(
    locale,
    Math.abs(value) >= 1 || value === 0
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { maximumSignificantDigits: 4 },
  ).format(value);
}

/** Reads what somebody types, such as "1.250,50" in German. */
export function parseMoney(text: string, locale: string) {
  const parts = new Intl.NumberFormat(locale).formatToParts(12_345.6);
  const decimal = parts.find(({ type }) => type === "decimal")?.value ?? ".";
  const group = parts.find(({ type }) => type === "group")?.value ?? ",";
  // Typed on a keypad, the other mark means the decimals too: "0,5" in English.
  const isGrouped =
    text.includes(decimal) ||
    new RegExp(`^\\s*[1-9]\\d{0,2}(?:[${group}]\\d{3})+\\s*$`, "u").test(text);
  const digits = (
    isGrouped
      ? text.replaceAll(group, "").replace(decimal, ".")
      : text.replace(group, ".")
  ).replace(/\s/gu, "");
  return /^(?:\d+\.?\d*|\.\d+)$/u.test(digits) ? Number(digits) : undefined;
}
