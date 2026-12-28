export function normalizeTitle(title: string): string {
  return title
    .replace(/[™®©℠]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function slugify(value: string): string {
  const slug = normalizeTitle(value).replace(/\s+/g, "-");
  return slug || "item";
}

export function parseDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("0000-00-00")) return null;
  return trimmed.slice(0, 10);
}

export function yearFromDate(value: string | null | undefined): number | null {
  const date = parseDate(value);
  if (!date) return null;
  const year = Number(date.slice(0, 4));
  return Number.isFinite(year) && year > 0 ? year : null;
}

export function secondsToMinutes(seconds: number | null | undefined): number | null {
  if (!seconds || seconds <= 0) return null;
  return Math.round(seconds / 60);
}

export function clampRating(value: number | null | undefined): number | null {
  if (value == null || Number.isNaN(value) || value <= 0) return null;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function nowIso(): string {
  return new Date().toISOString();
}
