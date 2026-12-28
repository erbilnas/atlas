import { describe, expect, it } from "vitest";
import { compactDetails, emptyDetails } from "../src/lib/details";
import {
  durationLabel,
  estimateDuration,
  filterUpNext,
  pickRandom,
  shortList,
  toUpNextCandidate,
  type UpNextCandidate,
} from "../src/lib/up-next";

function candidate(partial: Partial<UpNextCandidate> & Pick<UpNextCandidate, "id" | "title" | "mediaType">): UpNextCandidate {
  return {
    slug: partial.slug ?? partial.title.toLowerCase().replace(/\s+/g, "-"),
    collection: partial.collection ?? partial.mediaType,
    status: partial.status ?? "backlog",
    releaseYear: partial.releaseYear ?? 2020,
    coverUrl: "/api/images/placeholder",
    platform: partial.platform ?? null,
    genres: partial.genres ?? [],
    durationMinutes: partial.durationMinutes ?? null,
    durationSource: partial.durationSource ?? (partial.durationMinutes ? "stored" : null),
    ...partial,
  };
}

describe("up next suggestions", () => {
  it("uses stored runtimes and community completion estimates", () => {
    expect(
      estimateDuration("movie", compactDetails({ ...emptyDetails(), runtimeMinutes: 118 })),
    ).toEqual({ minutes: 118, source: "stored" });
    expect(
      estimateDuration(
        "game",
        compactDetails({ ...emptyDetails(), communityPlusMinutes: 740, playtimeMainMinutes: 500 }),
      ),
    ).toEqual({ minutes: 740, source: "community" });
    expect(
      estimateDuration(
        "show",
        compactDetails({ ...emptyDetails(), runtimeMinutes: 48, remainingEpisodes: 6 }),
      ),
    ).toEqual({ minutes: 288, source: "stored" });
    expect(estimateDuration("book", compactDetails({ ...emptyDetails(), pages: 320 }))).toEqual({
      minutes: null,
      source: null,
    });
    expect(estimateDuration("boardgame", compactDetails({ ...emptyDetails(), playingTime: 90 }))).toEqual({
      minutes: 90,
      source: "stored",
    });
  });

  it("says when an item has no duration data", () => {
    expect(durationLabel({ durationMinutes: null, durationSource: null })).toBe("No duration data");
    expect(durationLabel({ durationMinutes: 90, durationSource: "community" })).toBe("1 h 30 min community estimate");
  });

  it("filters by collection, time, genre, and platform", () => {
    const items = [
      candidate({
        id: 1,
        title: "Hades",
        mediaType: "game",
        platform: "PC",
        durationMinutes: 22,
        durationSource: "community",
      }),
      candidate({
        id: 2,
        title: "Past Lives",
        mediaType: "movie",
        status: "watchlist",
        genres: ["drama"],
        durationMinutes: 106,
      }),
      candidate({
        id: 3,
        title: "Piranesi",
        mediaType: "book",
        durationMinutes: null,
      }),
      candidate({
        id: 4,
        title: "Wingspan",
        mediaType: "boardgame",
        genres: ["strategy"],
        durationMinutes: 70,
      }),
    ];

    expect(filterUpNext(items, { collection: "movie", maxMinutes: null, genre: "all", platform: "all" }).matches.map((item) => item.title)).toEqual([
      "Past Lives",
    ]);
    expect(filterUpNext(items, { collection: "all", maxMinutes: 80, genre: "all", platform: "all" }).matches.map((item) => item.title)).toEqual([
      "Hades",
      "Wingspan",
    ]);
    expect(filterUpNext(items, { collection: "all", maxMinutes: 80, genre: "all", platform: "all" }).missingDuration).toBe(1);
    expect(filterUpNext(items, { collection: "all", maxMinutes: null, genre: "Drama", platform: "all" }).matches.map((item) => item.title)).toEqual([
      "Past Lives",
    ]);
    expect(filterUpNext(items, { collection: "all", maxMinutes: null, genre: "all", platform: "PC" }).matches.map((item) => item.title)).toEqual([
      "Hades",
    ]);
  });

  it("keeps a short candidate list and can pick one at random", () => {
    const items = Array.from({ length: 12 }, (_, index) =>
      candidate({ id: index + 1, title: `Title ${String(index + 1).padStart(2, "0")}`, mediaType: "movie", durationMinutes: 90 }),
    );
    expect(shortList(items)).toHaveLength(8);
    expect(pickRandom(items, () => 0)?.title).toBe("Title 01");
    expect(pickRandom([], () => 0)).toBeNull();
  });

  it("builds candidates from public catalog fields only", () => {
    const item = toUpNextCandidate({
      id: 9,
      slug: "celeste",
      title: "Celeste",
      mediaType: "game",
      status: "backlog",
      releaseYear: 2018,
      coverUrl: "/api/images/placeholder",
      platform: "Switch",
      details: compactDetails({ ...emptyDetails(), communityPlaytimeMinutes: 480, platform: "Switch" }),
    });
    expect(item.collection).toBe("Games");
    expect(item.durationMinutes).toBe(480);
    expect(item).not.toHaveProperty("customNotes");
  });
});
