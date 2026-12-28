export const BOARDGAMES_EMPTY_META = "In development";
export const BOARDGAMES_OVERVIEW_SOON = "Soon";

export function isBoardGamesShelfPending(count: number): boolean {
  return count <= 0;
}

export function overviewCollectionValue(href: string, count: number): string {
  if (href === "/boardgames" && isBoardGamesShelfPending(count)) {
    return BOARDGAMES_OVERVIEW_SOON;
  }
  return String(count).padStart(2, "0");
}
