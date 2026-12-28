import { describe, expect, it } from "vitest";
import { emptyDetails } from "../src/lib/details";
import { buildItemFacts, type ItemFactInput } from "../src/lib/item-facts";

function input(overrides: Partial<ItemFactInput> = {}): ItemFactInput {
  return {
    mediaType: "show",
    primarySource: "trakt",
    subtitle: null,
    releaseYear: 2011,
    startedAt: null,
    addedAt: "2020-01-02T00:00:00.000Z",
    rating: 100,
    playtimeMinutes: null,
    details: emptyDetails(),
    sources: [{ source: "trakt", externalUrl: "https://trakt.tv/shows/black-mirror", externalId: "show:1", platform: null, storefront: null }],
    hasSeasonProgress: false,
    hasAchievementsTable: false,
    ...overrides,
  };
}

function labels(facts: { label: string }[]): string[] {
  return facts.map((fact) => fact.label);
}

function group(facts: ReturnType<typeof buildItemFacts>, title: string) {
  return facts.groups.find((entry) => entry.title === title)?.facts ?? [];
}

describe("buildItemFacts", () => {
  it("keeps a TV show left column short and moves catalog facts into grouped cells", () => {
    const facts = buildItemFacts(
      input({
        hasSeasonProgress: true,
        details: {
          ...emptyDetails(),
          runtimeMinutes: 60,
          network: "Netflix",
          airStatus: "returning series",
          certification: "TV-MA",
          releaseDate: "2011-12-04",
          country: "gb",
          language: "en",
          communityRating: 8.5,
          votes: 33558,
          plays: 22,
          lastWatchedAt: "2026-04-30T12:00:00.000Z",
          watchedEpisodes: 22,
          airedEpisodes: 33,
          remainingEpisodes: 11,
        },
      }),
    );

    expect(labels(facts.personal)).toEqual(["My rating", "Plays", "Last watched"]);
    expect(facts.personal).toEqual([
      { label: "My rating", value: "100" },
      { label: "Plays", value: "22" },
      { label: "Last watched", value: "2026-04-30" },
    ]);
    expect(labels(group(facts, "Details"))).toEqual([
      "Released",
      "Runtime",
      "Network",
      "Air status",
      "Certification",
      "Country",
      "Language",
    ]);
    expect(group(facts, "Details").find((fact) => fact.label === "Year")).toBeUndefined();
    expect(group(facts, "Community")).toEqual([{ label: "Community rating", value: "8.5 · 33,558 votes" }]);
    expect(group(facts, "Activity")).toEqual([]);
    expect(facts.groups.some((entry) => entry.facts.some((fact) => fact.label.startsWith("Episodes")))).toBe(false);
    expect(facts.sources).toEqual([
      {
        source: "trakt",
        name: "Trakt",
        href: "https://trakt.tv/shows/black-mirror",
        fallback: null,
      },
    ]);
  });

  it("keeps combined episode counts when season progress is absent", () => {
    const facts = buildItemFacts(
      input({
        details: {
          ...emptyDetails(),
          watchedEpisodes: 4,
          airedEpisodes: 10,
          remainingEpisodes: 6,
        },
      }),
    );
    expect(facts.personal).toContainEqual({ label: "Episodes", value: "4 / 10 aired · 6 left" });
  });

  it("builds a game playtime breakdown and drops achievement duplicates when the table is shown", () => {
    const facts = buildItemFacts(
      input({
        mediaType: "game",
        primarySource: "hltb",
        rating: 90,
        playtimeMinutes: 185,
        hasAchievementsTable: true,
        sources: [
          {
            source: "hltb",
            externalUrl: "https://howlongtobeat.com/game/1",
            externalId: "1",
            platform: "PC",
            storefront: "Steam",
          },
        ],
        details: {
          ...emptyDetails(),
          platform: "PC",
          storefront: "Steam",
          playCount: 2,
          gameType: "game",
          playtimeMainMinutes: 720,
          playtimeExtrasMinutes: 1080,
          playtimeCompletionistMinutes: 1800,
          playtimeCoopMinutes: 240,
          playtimeMultiplayerMinutes: 90,
          communityPlaytimeMinutes: 800,
          communityPlusMinutes: 1200,
          communityScore: 86,
          earnedAwards: 40,
          totalAwards: 50,
          achievementPercent: 80,
          lastPlayedAt: "2026-11-02",
          dateAdded: "2024-05-01",
        },
        startedAt: "2026-10-01",
      }),
    );

    expect(labels(facts.personal)).toEqual(["My rating", "Playtime", "Plays", "Last played"]);
    expect(group(facts, "Playtime").map((fact) => fact.label)).toEqual([
      "Main story",
      "Main + extras",
      "Completionist",
      "Co-op",
      "Multiplayer",
    ]);
    expect(group(facts, "Community").map((fact) => fact.label)).toEqual([
      "Community score",
      "Community time",
      "Community extras",
    ]);
    expect(group(facts, "Activity")).toEqual([
      { label: "Date added", value: "2024-05-01" },
      { label: "Started", value: "2026-10-01" },
    ]);
    expect(facts.groups.flatMap((entry) => entry.facts).some((fact) => fact.label === "Achievements")).toBe(false);
  });

  it("keeps combined awards when no achievements table is rendered", () => {
    const facts = buildItemFacts(
      input({
        mediaType: "game",
        primarySource: "exophase",
        details: {
          ...emptyDetails(),
          earnedAwards: 12,
          totalAwards: 40,
          achievementPercent: 30,
        },
      }),
    );
    expect(group(facts, "Activity")).toContainEqual({ label: "Achievements", value: "12/40 · 30%" });
  });

  it("falls back to the source user rating and keeps book catalog fields", () => {
    const facts = buildItemFacts(
      input({
        mediaType: "book",
        primarySource: "goodreads",
        subtitle: "Ursula K. Le Guin",
        rating: null,
        sources: [{ source: "goodreads", externalUrl: null, externalId: "123", platform: null, storefront: null }],
        details: {
          ...emptyDetails(),
          userRating: 5,
          authors: "Ursula K. Le Guin, Someone Else With A Very Long Credit Line",
          publisher: "Harper & Row",
          binding: "Paperback",
          isbn: "9780441478125",
          pages: 304,
          yearPublished: 1974,
          originalYear: 1969,
          dateRead: "2026-12-04",
          dateAdded: "2026-01-10",
          bookshelves: "sci-fi · favorites · to-read-again-someday",
          readCount: 2,
          ownedCopies: 1,
        },
      }),
    );

    expect(facts.personal).toEqual([
      { label: "My rating", value: "5" },
      { label: "Date read", value: "2026-12-04" },
      { label: "Read count", value: "2" },
    ]);
    expect(group(facts, "Details").map((fact) => fact.label)).toEqual([
      "Year",
      "Authors",
      "Publisher",
      "Binding",
      "ISBN",
      "Pages",
      "Published",
      "Original year",
    ]);
    expect(group(facts, "Activity")).toEqual([
      { label: "Date added", value: "2026-01-10" },
      { label: "Shelves", value: "sci-fi · favorites · to-read-again-someday" },
      { label: "Owned copies", value: "1" },
    ]);
    expect(facts.sources[0]).toEqual({
      source: "goodreads",
      name: "Goodreads",
      href: null,
      fallback: "123",
    });
  });

  it("does not repeat a shared BGG community score and keeps session facts", () => {
    const facts = buildItemFacts(
      input({
        mediaType: "boardgame",
        primarySource: "bgg",
        rating: 80,
        details: {
          ...emptyDetails(),
          playCount: 7,
          minPlayers: 2,
          maxPlayers: 5,
          playingTime: 90,
          communityRating: 7.8,
          communityAverage: 7.8,
          rank: 42,
          weight: 3.21,
          publisher: "Lookout Games",
        },
      }),
    );

    expect(labels(facts.personal)).toEqual(["My rating", "Plays"]);
    expect(group(facts, "Details").map((fact) => fact.label)).toEqual([
      "Year",
      "Publisher",
      "Players",
      "Session length",
      "Weight",
    ]);
    expect(group(facts, "Community")).toEqual([
      { label: "BGG average", value: "7.8" },
      { label: "BGG rank", value: "42" },
    ]);
  });

  it("omits empty groups for a sparse item", () => {
    const facts = buildItemFacts(
      input({
        mediaType: "movie",
        rating: null,
        releaseYear: 1999,
        details: emptyDetails(),
        sources: [],
      }),
    );
    expect(facts.personal).toEqual([]);
    expect(facts.groups).toEqual([{ title: "Details", facts: [{ label: "Year", value: "1999" }] }]);
    expect(facts.sources).toEqual([]);
  });

  it("skips Trakt date added and still shows theater activity", () => {
    const trakt = buildItemFacts(input({ addedAt: "2026-01-01" }));
    expect(trakt.groups.flatMap((entry) => entry.facts).some((fact) => fact.label === "Date added")).toBe(false);

    const theater = buildItemFacts(
      input({
        mediaType: "theater",
        primarySource: "tiyatrolar",
        addedAt: "2026-03-08",
        details: { ...emptyDetails(), userRating: 8, communityRating: 7.2 },
        rating: null,
      }),
    );
    expect(theater.personal).toEqual([
      { label: "My rating", value: "8" },
      { label: "Date added", value: "2026-03-08" },
    ]);
    expect(group(theater, "Community")).toEqual([{ label: "Community rating", value: "7.2" }]);
  });
});
