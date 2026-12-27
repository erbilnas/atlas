import { eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import { normalizeTitle, nowIso } from "./normalize";

export type TitleMatch = {
  mediaItemId: number;
  confidence: number;
};

export function findGameMatch(
  title: string,
  games: Array<{ id: number; normalizedTitle: string; title: string }>,
): TitleMatch | null {
  const needle = normalizeTitle(title);
  if (!needle) return null;

  const exact = games.find((game) => game.normalizedTitle === needle);
  if (exact) return { mediaItemId: exact.id, confidence: 100 };

  const contains = games.find(
    (game) => game.normalizedTitle.includes(needle) || needle.includes(game.normalizedTitle),
  );
  if (contains && Math.min(contains.normalizedTitle.length, needle.length) >= 6) {
    return { mediaItemId: contains.id, confidence: 80 };
  }
  return null;
}

export function linkAchievementsToGames(): number {
  const db = getDb();
  const games = db
    .select({
      id: schema.mediaItems.id,
      title: schema.mediaItems.title,
      normalizedTitle: schema.mediaItems.normalizedTitle,
    })
    .from(schema.mediaItems)
    .where(eq(schema.mediaItems.mediaType, "game"))
    .all();

  const summaries = db.select().from(schema.achievementSummaries).all();
  let linked = 0;

  for (const summary of summaries) {
    const match = findGameMatch(summary.title, games);
    if (!match) continue;

    db.update(schema.achievementSummaries)
      .set({ mediaItemId: match.mediaItemId })
      .where(eq(schema.achievementSummaries.id, summary.id))
      .run();

    const existing = db
      .select()
      .from(schema.mediaLinks)
      .where(eq(schema.mediaLinks.mediaItemId, match.mediaItemId))
      .all()
      .find((link) => link.targetType === "achievement" && link.targetId === summary.exophaseMasterId);

    if (!existing) {
      db.insert(schema.mediaLinks)
        .values({
          mediaItemId: match.mediaItemId,
          targetType: "achievement",
          targetId: summary.exophaseMasterId,
          matchConfidence: match.confidence,
          isManual: false,
          createdAt: nowIso(),
        })
        .run();
    }
    linked += 1;
  }

  return linked;
}
