import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import { normalizeTitle, nowIso } from "./normalize";

export type TitleMatch = {
  mediaItemId: number;
  confidence: number;
};

type GameCandidate = { id: number; normalizedTitle: string; title: string };

const SUFFIX_PHRASES = [
  "game of the year edition deluxe",
  "game of the year edition",
  "game of the year",
  "goty edition deluxe",
  "goty edition",
  "the definitive edition",
  "definitive edition",
  "the complete edition",
  "complete edition",
  "enhanced edition",
  "anniversary edition",
  "legendary edition",
  "deluxe edition",
  "ultimate edition",
  "gold edition",
  "special edition",
  "extended edition",
  "standard edition",
  "maximum edition",
  "collector s edition",
  "collectors edition",
  "digital deluxe edition",
  "the director s cut",
  "director s cut",
  "directors cut",
  "the final cut",
  "final cut",
  "campaign remastered",
  "remastered edition",
  "hd edition",
  "early access",
  "nintendo switch",
  "playstation 5",
  "playstation 4",
  "playstation 3",
  "xbox series x",
  "xbox series s",
  "xbox one",
  "for windows 10",
  "windows 10",
  "remastered",
  "remaster",
  "complete",
  "goty",
  "deluxe",
  "redux",
  "ps5",
  "ps4",
  "ps3",
  "psn",
  "xbox",
  "steam",
  "windows",
  "dlc",
  "pc",
].sort((left, right) => right.split(" ").length - left.split(" ").length || right.length - left.length);

function stripEditionSuffixes(normalized: string): string {
  let tokens = normalized.split(" ").filter(Boolean);
  let changed = true;
  while (tokens.length > 1 && changed) {
    changed = false;
    for (const phrase of SUFFIX_PHRASES) {
      const suffix = phrase.split(" ");
      if (tokens.length > suffix.length && tokens.slice(-suffix.length).join(" ") === phrase) {
        tokens = tokens.slice(0, -suffix.length);
        changed = true;
        break;
      }
    }
  }
  return tokens.join(" ");
}

function candidateKey(game: GameCandidate): string {
  return game.normalizedTitle || normalizeTitle(game.title);
}

export function findGameMatch(title: string, games: GameCandidate[]): TitleMatch | null {
  const needle = normalizeTitle(title);
  if (!needle) return null;

  const exact = games.filter((game) => candidateKey(game) === needle);
  if (exact.length === 1) return { mediaItemId: exact[0]!.id, confidence: 100 };
  if (exact.length > 1) return { mediaItemId: exact[0]!.id, confidence: 100 };

  const needleCore = stripEditionSuffixes(needle);
  if (!needleCore) return null;

  const stripped = games.filter((game) => stripEditionSuffixes(candidateKey(game)) === needleCore);
  if (stripped.length === 1) return { mediaItemId: stripped[0]!.id, confidence: 90 };
  if (stripped.length > 1) {
    const base = stripped.filter((game) => candidateKey(game) === needleCore);
    if (base.length === 1) return { mediaItemId: base[0]!.id, confidence: 90 };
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
    .all()
    .map((game) => ({
      ...game,
      normalizedTitle: normalizeTitle(game.title),
    }));

  const summaries = db.select().from(schema.achievementSummaries).all();
  const existingLinks = db
    .select()
    .from(schema.mediaLinks)
    .where(eq(schema.mediaLinks.targetType, "achievement"))
    .all();
  const manualByTarget = new Map(
    existingLinks.filter((link) => link.isManual).map((link) => [link.targetId, link]),
  );

  db.delete(schema.mediaLinks)
    .where(and(eq(schema.mediaLinks.targetType, "achievement"), eq(schema.mediaLinks.isManual, false)))
    .run();

  let linked = 0;

  for (const summary of summaries) {
    const manual = manualByTarget.get(summary.exophaseMasterId);
    const match = manual
      ? { mediaItemId: manual.mediaItemId, confidence: manual.matchConfidence }
      : findGameMatch(summary.title, games);

    db.update(schema.achievementSummaries)
      .set({
        mediaItemId: match?.mediaItemId ?? null,
        normalizedTitle: normalizeTitle(summary.title),
      })
      .where(eq(schema.achievementSummaries.id, summary.id))
      .run();

    if (!match) continue;

    if (!manual) {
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
