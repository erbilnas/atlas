import { describe, expect, it } from "vitest";
import { getDb, getSqlite, schema } from "../src/db";
import { detailsFromSourceRaw } from "../src/lib/details";
import { publicHltbRaw } from "../src/lib/connectors/hltb";

describe("privacy migrations and fallbacks", () => {
  it("strips Goodreads private notes and HLTB personal notes from stored raw JSON", () => {
    const db = getDb();
    const sqlite = getSqlite();
    const now = new Date().toISOString();
    const book = db
      .insert(schema.mediaItems)
      .values({
        slug: "book-private-notes",
        mediaType: "book",
        title: "Private Notes Book",
        normalizedTitle: "private notes book",
        status: "completed",
        primarySource: "goodreads",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.sourceRecords)
      .values({
        mediaItemId: book.id,
        source: "goodreads",
        externalId: "private-1",
        rawJson: JSON.stringify({ Title: "Dune", "Private Notes": "secret shelf note" }),
        syncedAt: now,
      })
      .run();

    const game = db
      .insert(schema.mediaItems)
      .values({
        slug: "game-private-notes",
        mediaType: "game",
        title: "Private Notes Game",
        normalizedTitle: "private notes game",
        status: "completed",
        primarySource: "hltb",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.sourceRecords)
      .values({
        mediaItemId: game.id,
        source: "hltb",
        externalId: "private-game",
        rawJson: JSON.stringify({
          custom_title: "Hades",
          play_notes: "do not publish",
          review_notes: "A sharp run.",
          retired_notes: "nope",
        }),
        syncedAt: now,
      })
      .run();

    sqlite.exec(`
      UPDATE source_records
      SET raw_json = json_remove(raw_json, '$."Private Notes"')
      WHERE source = 'goodreads' AND raw_json IS NOT NULL AND json_valid(raw_json);
      UPDATE source_records
      SET raw_json = json_remove(raw_json, '$.play_notes', '$.retired_notes')
      WHERE source = 'hltb' AND raw_json IS NOT NULL AND json_valid(raw_json);
    `);

    const goodreads = sqlite.prepare("SELECT raw_json FROM source_records WHERE external_id = 'private-1'").get() as {
      raw_json: string;
    };
    const hltb = sqlite.prepare("SELECT raw_json FROM source_records WHERE external_id = 'private-game'").get() as {
      raw_json: string;
    };
    expect(goodreads.raw_json).not.toContain("Private Notes");
    expect(goodreads.raw_json).not.toContain("secret shelf note");
    expect(hltb.raw_json).not.toContain("play_notes");
    expect(hltb.raw_json).toContain("review_notes");
  });

  it("unwraps Goodreads ISBNs and ignores HLTB play notes on display fallback", () => {
    const book = detailsFromSourceRaw(
      "goodreads",
      JSON.stringify({
        ISBN13: '="9780441478125"',
        "Date Read": "2026/12/04",
        Author: "Ursula K. Le Guin",
      }),
    );
    expect(book?.isbn).toBe("9780441478125");
    expect(book?.dateRead).toBe("2026-12-04");

    const game = detailsFromSourceRaw(
      "hltb",
      JSON.stringify({
        play_notes: "private play note",
        review_notes: "Public review",
        game_type: "game",
        comp_plus_g: 3600,
      }),
    );
    expect(game?.review).toBe("Public review");
    expect(game?.gameType).toBe("game");
    expect(game?.communityPlusMinutes).toBe(60);
  });

  it("drops personal HLTB note fields from stored payloads", () => {
    const safe = publicHltbRaw({
      id: 1,
      game_id: 2,
      custom_title: "Hades",
      play_notes: "secret",
      review_notes: "ok",
      retired_notes: "no",
    });
    expect(safe).not.toHaveProperty("play_notes");
    expect(safe.review_notes).toBe("ok");
  });
});
