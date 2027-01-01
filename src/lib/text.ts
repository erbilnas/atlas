const NAMED_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  quot: '"',
  lt: "<",
  gt: ">",
};

function decodeCodePoint(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return fallback;
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|nbsp|amp|quot|lt|gt);/gi, (match, entity: string) => {
    const key = entity.toLowerCase();
    if (key.startsWith("#x")) {
      return decodeCodePoint(Number.parseInt(key.slice(2), 16), match);
    }
    if (key.startsWith("#")) {
      return decodeCodePoint(Number.parseInt(key.slice(1), 10), match);
    }
    return NAMED_ENTITIES[key] ?? match;
  });
}

export function plainText(value: string | null | undefined): string | null {
  if (!value) return null;
  const decoded = decodeEntities(value);
  const stripped = decoded.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return stripped || null;
}

export function omitPrivateNotes<T extends Record<string, unknown>>(row: T): Omit<T, "Private Notes"> {
  const { "Private Notes": _privateNotes, ...safe } = row;
  void _privateNotes;
  return safe;
}

export function parseTagsJson(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0);
  } catch {
    return [];
  }
}

export function titleCaseLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  const words = value
    .replace(/[-_]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.toLowerCase());
  if (words.length === 0) return null;
  words[0] = words[0]!.charAt(0).toUpperCase() + words[0]!.slice(1);
  return words.join(" ");
}
