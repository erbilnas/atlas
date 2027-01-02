import { libraryHref, loadLibraryPage, type LibraryPage, type LibraryTab } from "./library";
import type { MediaType } from "../db/schema";

export function resolveLibraryRoute(
  types: MediaType[],
  tabs: LibraryTab[],
  url: URL,
  pathname: string,
):
  | { redirect: string }
  | { library: LibraryPage; canonical: string; prev?: string; next?: string } {
  const library = loadLibraryPage(types, tabs, url);
  const canonical = libraryHref(pathname, library.query);
  const current = `${url.pathname}${url.search}`;
  if (current !== canonical) {
    return { redirect: canonical };
  }
  return {
    library,
    canonical,
    prev: library.page > 1 ? libraryHref(pathname, library.query, { page: library.page - 1 }) : undefined,
    next:
      library.page < library.pageCount ? libraryHref(pathname, library.query, { page: library.page + 1 }) : undefined,
  };
}
