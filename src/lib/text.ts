export function plainText(value: string | null | undefined): string | null {
  if (!value) return null;
  const stripped = value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
  return stripped || null;
}

export function omitPrivateNotes<T extends Record<string, unknown>>(row: T): Omit<T, "Private Notes"> {
  const { "Private Notes": _privateNotes, ...safe } = row;
  void _privateNotes;
  return safe;
}
