import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "../src/db";
import { saveUserExtension, upsertMediaFromSource } from "../src/lib/store";

describe("user_extensions preservation", () => {
  it("does not overwrite local notes when a source syncs again", async () => {
    const mediaItemId = await upsertMediaFromSource({
      mediaType: "game",
      title: "Hades",
      status: "playing",
      primarySource: "hltb",
      source: "hltb",
      externalId: "hades-1",
      rating: 90,
    });

    saveUserExtension(mediaItemId, {
      customNotes: "Keep this note",
      tagsJson: JSON.stringify(["favorite-run"]),
      extraPlaytimeMinutes: 40,
      isFavorite: true,
    });

    await upsertMediaFromSource({
      mediaType: "game",
      title: "Hades",
      status: "completed",
      primarySource: "hltb",
      source: "hltb",
      externalId: "hades-1",
      rating: 100,
    });

    const db = getDb();
    const item = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.id, mediaItemId)).get();
    const extension = db
      .select()
      .from(schema.userExtensions)
      .where(eq(schema.userExtensions.mediaItemId, mediaItemId))
      .get();

    expect(item?.status).toBe("completed");
    expect(extension?.customNotes).toBe("Keep this note");
    expect(extension?.isFavorite).toBe(true);
    expect(extension?.extraPlaytimeMinutes).toBe(40);
  });
});
