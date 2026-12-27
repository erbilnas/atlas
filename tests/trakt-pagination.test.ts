import { afterEach, describe, expect, it, vi } from "vitest";
import { traktGetAllPages } from "../src/lib/connectors/trakt";

describe("Trakt pagination", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("follows X-Pagination-Page-Count across multiple pages", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("limit")).toBe("100");
      const page = Number(url.searchParams.get("page"));
      const body = page === 1 ? [{ id: 1 }, { id: 2 }] : page === 2 ? [{ id: 3 }] : [];
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Pagination-Page-Count": "2",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const rows = await traktGetAllPages<{ id: number }>("/users/erbilnas/watched/movies");
    expect(rows).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("page=1");
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("page=2");
  });

  it("preserves existing query params while adding page and limit", async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("extended")).toBe("full");
      expect(url.searchParams.get("limit")).toBe("100");
      return new Response(JSON.stringify([{ id: 9 }]), {
        status: 200,
        headers: { "X-Pagination-Page-Count": "1" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const rows = await traktGetAllPages<{ id: number }>("/users/erbilnas/ratings/movies?extended=full");
    expect(rows).toEqual([{ id: 9 }]);
  });
});
