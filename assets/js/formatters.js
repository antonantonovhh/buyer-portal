/**
 * Форматирование сумм из целых копеек, плюрализация и экранирование HTML.
 * Все расчёты ведутся в целых копейках, чтобы исключить ошибки IEEE-754.
 */

const RUB_INT = new Intl.NumberFormat("ru-RU", {
  maximumFractionDigits: 0,
});

const RUB_DEC = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatMoneyFromKopecks(kopecks) {
  if (typeof kopecks !== "number" || !Number.isFinite(kopecks)) {
    return "—";
  }
  const hasFractional = Math.abs(kopecks % 100) !== 0;
  const rubles = kopecks / 100;
  return `${hasFractional ? RUB_DEC.format(rubles) : RUB_INT.format(rubles)} ₽`;
}

export function pluralize(count, one, few, many) {
  const mod100 = Math.abs(count) % 100;
  const mod10 = mod100 % 10;
  if (mod100 > 10 && mod100 < 20) return many;
  if (mod10 > 1 && mod10 < 5) return few;
  if (mod10 === 1) return one;
  return many;
}

export function pluralizePositions(count) {
  return `${count} ${pluralize(count, "позиция", "позиции", "позиций")}`;
}

export function escapeHtml(value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function parseEtaShort(etaText) {
  if (!etaText) return { short: "Уточняется", tone: "pending" };
  const lower = etaText.toLowerCase();
  if (lower.includes("2-3") || lower.includes("2–3")) {
    return { short: "2–3 раб. дня", sub: "после оплаты", tone: "fast" };
  }
  if (lower.includes("5-7") || lower.includes("5–7")) {
    return { short: "5–7 раб. дней", sub: "после оплаты", tone: "medium" };
  }
  return { short: etaText, sub: "", tone: "fast" };
}
