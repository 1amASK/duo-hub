export function formatMoney(amount: number, digits = 0): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return amount < 0 ? `−$${formatted}` : `$${formatted}`;
}

export function formatMoneyExact(amount: number): string {
  const digits = Number.isInteger(amount) ? 0 : 2;
  return formatMoney(amount, digits);
}

export function formatAccountBalance(amount: number): string {
  return formatMoney(amount, 2);
}

export function formatRecurringAmount(
  amount: number,
  cadence: "weekly" | "monthly" | "yearly",
  approx = false,
): string {
  const prefix = approx ? "~" : "";
  const value = `${prefix}${formatMoneyExact(amount)}`;
  switch (cadence) {
    case "weekly":
      return `${value}/wk`;
    case "monthly":
      return value;
    case "yearly":
      return `${value}/yr`;
    default: {
      const exhaustive: never = cadence;
      return exhaustive;
    }
  }
}

export function accountTitle(label: string, last4: string | null, asOf: string | null): string {
  const digits = last4 && /^\d{4}$/.test(last4) ? ` ··${last4}` : "";
  const dated = asOf ? ` · ${asOf}` : "";
  return `${label}${digits}${dated}`;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
