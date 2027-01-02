import type { MediaType } from "../db/schema";
import { collectionLabel } from "./labels";
import { normalizeTitle } from "./normalize";

export function foldSearchTitle(value: string): string {
  return normalizeTitle(value.replaceAll("ı", "i").replaceAll("İ", "i"));
}

export const SEARCH_RESULT_LIMIT = 8;
export const SEARCH_QUERY_MAX_LENGTH = 80;

export type SearchCandidate = {
  slug: string;
  title: string;
  mediaType: MediaType;
  releaseYear: number | null;
  coverImageId: number | null;
  hidden?: boolean;
};

export type SearchHit = {
  slug: string;
  title: string;
  collection: string;
  year: number | null;
  coverUrl: string;
};

export const SEARCH_HIT_KEYS = ["slug", "title", "collection", "year", "coverUrl"] as const;

export function sanitizeSearchQuery(raw: string | null | undefined): string {
  return (raw ?? "").trim().slice(0, SEARCH_QUERY_MAX_LENGTH);
}

export function searchTokens(query: string): string[] {
  const folded = foldSearchTitle(query);
  return folded ? folded.split(" ") : [];
}

export function titleMatchesQuery(title: string, query: string): boolean {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return false;
  const haystack = foldSearchTitle(title);
  return tokens.every((token) => haystack.includes(token));
}

function matchRank(title: string, query: string): number {
  const haystack = foldSearchTitle(title);
  const needle = foldSearchTitle(query);
  if (!needle) return 9;
  if (haystack === needle) return 0;
  if (haystack.startsWith(needle)) return 1;
  if (haystack.includes(needle)) return 2;
  return 3;
}

export function coverSrc(coverImageId: number | null, width = 200): string {
  return coverImageId ? `/api/images/${coverImageId}?w=${width}` : "/api/images/placeholder";
}

export function coverSrcSet(coverImageId: number | null): string | undefined {
  return coverImageId ? `${coverSrc(coverImageId, 200)} 200w, ${coverSrc(coverImageId, 400)} 400w` : undefined;
}

/** Cards sit near 132-180 CSS px, so 1x stays on 200w and 2x can pick 400w. */
export const LIBRARY_COVER_SIZES = "(max-width: 560px) min(45vw, 200px), 160px";

export function toSearchHit(item: SearchCandidate): SearchHit {
  return {
    slug: item.slug,
    title: item.title,
    collection: collectionLabel(item.mediaType),
    year: item.releaseYear,
    coverUrl: coverSrc(item.coverImageId),
  };
}

export function searchCatalog(
  candidates: SearchCandidate[],
  query: string,
  limit = SEARCH_RESULT_LIMIT,
): SearchHit[] {
  const cleaned = sanitizeSearchQuery(query);
  if (!cleaned) return [];
  const bounded = Math.max(1, Math.min(limit, SEARCH_RESULT_LIMIT));
  return candidates
    .filter((item) => !item.hidden)
    .filter((item) => titleMatchesQuery(item.title, cleaned))
    .sort(
      (left, right) =>
        matchRank(left.title, cleaned) - matchRank(right.title, cleaned) ||
        left.title.length - right.title.length ||
        left.title.localeCompare(right.title),
    )
    .slice(0, bounded)
    .map(toSearchHit);
}

export function publicSearchPayload(hits: SearchHit[]): { results: SearchHit[] } {
  return {
    results: hits.map((hit) => ({
      slug: hit.slug,
      title: hit.title,
      collection: hit.collection,
      year: hit.year,
      coverUrl: hit.coverUrl,
    })),
  };
}
