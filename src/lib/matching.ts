import { and, eq } from "drizzle-orm";
import { getDb, getSqlite, schema } from "../db";
import { normalizeTitle, nowIso } from "./normalize";

export const MATCHER_VERSION = 2;

export type TitleMatch = {
  mediaItemId: number;
  confidence: number;
};

export type GameCandidate = {
  id: number;
  normalizedTitle: string;
  title: string;
  releaseYear?: number | null;
};

type IndexedGame = GameCandidate & {
  key: string;
  core: string;
  loose: string;
  year: number | null;
  yearlessCore: string;
};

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
  "challenger edition",
  "farewell edition",
  "sunset edition",
  "palace edition",
  "gourmet edition",
  "legacy edition",
  "classic edition",
  "the director s cut",
  "director s cut",
  "directors cut",
  "the final cut",
  "final cut",
  "campaign remastered",
  "remastered edition",
  "hd edition",
  "cloud version",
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
  "enhanced",
  "goty",
  "deluxe",
  "redux",
  "xb1",
  "xb360",
  "ps5",
  "ps4",
  "ps3",
  "psn",
  "xbox",
  "steam",
  "windows",
  "pc",
].sort((left, right) => right.split(" ").length - left.split(" ").length || right.length - left.length);

const HLTB_ONLY_SUFFIXES = [
  "game preview",
  "early access",
  "open playtest",
  "technical test",
  "open alpha",
  "open beta",
  "tech test",
  "playtest",
  "multiplayer",
  "demo",
  "dlc",
].sort((left, right) => right.split(" ").length - left.split(" ").length || right.length - left.length);

const PUBLISHER_PREFIXES = ["tom clancy s", "ea sports", "disney pixar"].sort(
  (left, right) => right.split(" ").length - left.split(" ").length,
);

function stripPhrases(normalized: string, phrases: string[]): string {
  let tokens = normalized.split(" ").filter(Boolean);
  let changed = true;
  while (tokens.length > 1 && changed) {
    changed = false;
    for (const phrase of phrases) {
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

function stripEditionSuffixes(normalized: string): string {
  return stripPhrases(normalized, SUFFIX_PHRASES);
}

function stripHltbCatalogSuffixes(normalized: string): string {
  return stripPhrases(stripEditionSuffixes(normalized), HLTB_ONLY_SUFFIXES);
}

function stripLoosePrefix(normalized: string): string {
  let tokens = normalized.split(" ").filter(Boolean);
  let changed = true;
  while (tokens.length > 1 && changed) {
    changed = false;
    if (tokens[0] === "the") {
      tokens = tokens.slice(1);
      changed = true;
      continue;
    }
    for (const prefix of PUBLISHER_PREFIXES) {
      const head = prefix.split(" ");
      if (tokens.length > head.length && tokens.slice(0, head.length).join(" ") === prefix) {
        tokens = tokens.slice(head.length);
        changed = true;
        break;
      }
    }
  }
  return tokens.join(" ");
}

function splitTrailingYear(title: string): { title: string; year: number | null } {
  const match = title.trim().match(/^(.*?)[\s:–-]*\(((?:19|20)\d{2})\)\s*$/);
  if (!match?.[1] || !match[2]) return { title, year: null };
  return { title: match[1].trim(), year: Number(match[2]) };
}

function stripClassicTag(title: string): string {
  return title.replace(/\s*\(classic\)\s*$/i, "").trim() || title;
}

function candidateKey(game: GameCandidate): string {
  return normalizeTitle(game.title) || game.normalizedTitle;
}

function indexGames(games: GameCandidate[]): {
  exact: Map<string, IndexedGame[]>;
  core: Map<string, IndexedGame[]>;
  loose: Map<string, IndexedGame[]>;
  hltbCatalog: Map<string, IndexedGame[]>;
  yearCore: Map<string, IndexedGame[]>;
} {
  const exact = new Map<string, IndexedGame[]>();
  const core = new Map<string, IndexedGame[]>();
  const loose = new Map<string, IndexedGame[]>();
  const hltbCatalog = new Map<string, IndexedGame[]>();
  const yearCore = new Map<string, IndexedGame[]>();

  const push = (map: Map<string, IndexedGame[]>, key: string, game: IndexedGame) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(game);
    else map.set(key, [game]);
  };

  for (const game of games) {
    const key = candidateKey(game);
    const split = splitTrailingYear(stripClassicTag(game.title));
    const yearlessKey = normalizeTitle(split.title);
    const indexed: IndexedGame = {
      ...game,
      key,
      core: stripEditionSuffixes(normalizeTitle(stripClassicTag(game.title))),
      loose: stripLoosePrefix(stripEditionSuffixes(normalizeTitle(stripClassicTag(game.title)))),
      year: split.year ?? game.releaseYear ?? null,
      yearlessCore: stripEditionSuffixes(yearlessKey),
    };
    push(exact, indexed.key, indexed);
    push(core, indexed.core, indexed);
    push(loose, indexed.loose, indexed);
    push(hltbCatalog, stripLoosePrefix(stripHltbCatalogSuffixes(key)), indexed);
    if (indexed.year) push(yearCore, `${indexed.yearlessCore}|${indexed.year}`, indexed);
  }

  return { exact, core, loose, hltbCatalog, yearCore };
}

function uniqueMatch(candidates: IndexedGame[] | undefined, confidence: number): TitleMatch | null {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return { mediaItemId: candidates[0]!.id, confidence };
  const ids = new Set(candidates.map((game) => game.id));
  if (ids.size === 1) return { mediaItemId: candidates[0]!.id, confidence };
  return null;
}

function uniqueBaseMatch(
  candidates: IndexedGame[] | undefined,
  core: string,
  confidence: number,
): TitleMatch | null {
  const unique = uniqueMatch(candidates, confidence);
  if (unique) return unique;
  if (!candidates) return null;
  const base = candidates.filter((game) => game.key === core);
  return uniqueMatch(base, confidence);
}

const indexCache = new WeakMap<GameCandidate[], ReturnType<typeof indexGames>>();

function indexFor(games: GameCandidate[]): ReturnType<typeof indexGames> {
  const cached = indexCache.get(games);
  if (cached) return cached;
  const index = indexGames(games);
  indexCache.set(games, index);
  return index;
}

export function findGameMatch(title: string, games: GameCandidate[]): TitleMatch | null {
  return matchAgainstIndex(title, indexFor(games));
}

function matchAgainstIndex(
  title: string,
  index: ReturnType<typeof indexGames>,
): TitleMatch | null {
  const needle = normalizeTitle(title);
  if (!needle) return null;

  const exact = index.exact.get(needle);
  if (exact && exact.length > 0) return { mediaItemId: exact[0]!.id, confidence: 100 };

  const split = splitTrailingYear(stripClassicTag(title));
  const yearlessNeedle = normalizeTitle(split.title);
  const needleCore = stripEditionSuffixes(yearlessNeedle || needle);
  if (!needleCore) return null;

  if (split.year) {
    const yearHit = uniqueMatch(index.yearCore.get(`${needleCore}|${split.year}`), 90);
    if (yearHit) return yearHit;
    return null;
  }

  const coreHit = uniqueBaseMatch(index.core.get(needleCore), needleCore, 90);
  if (coreHit) return coreHit;

  const looseNeedle = stripLoosePrefix(needleCore);
  const looseHit = uniqueMatch(index.loose.get(looseNeedle), 90);
  if (looseHit) return looseHit;

  return uniqueMatch(index.hltbCatalog.get(looseNeedle), 90);
}

export function linkAchievementsToGames(): number {
  const db = getDb();
  const games = db
    .select({
      id: schema.mediaItems.id,
      title: schema.mediaItems.title,
      normalizedTitle: schema.mediaItems.normalizedTitle,
      releaseYear: schema.mediaItems.releaseYear,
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
  const index = indexGames(games);

  const rebuild = getSqlite().transaction(() => {
    db.delete(schema.mediaLinks)
      .where(and(eq(schema.mediaLinks.targetType, "achievement"), eq(schema.mediaLinks.isManual, false)))
      .run();

    let linked = 0;
    for (const summary of summaries) {
      const manual = manualByTarget.get(summary.exophaseMasterId);
      const match = manual
        ? { mediaItemId: manual.mediaItemId, confidence: manual.matchConfidence }
        : matchAgainstIndex(summary.title, index);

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
  });

  return rebuild();
}

export function linkSteamLibraryToGames(): number {
  const db = getDb();
  const games = db
    .select({
      id: schema.mediaItems.id,
      title: schema.mediaItems.title,
      normalizedTitle: schema.mediaItems.normalizedTitle,
      releaseYear: schema.mediaItems.releaseYear,
    })
    .from(schema.mediaItems)
    .where(eq(schema.mediaItems.mediaType, "game"))
    .all()
    .map((game) => ({
      ...game,
      normalizedTitle: normalizeTitle(game.title),
    }));

  const library = db.select().from(schema.steamLibrary).all();
  const index = indexGames(games);

  const rebuild = getSqlite().transaction(() => {
    let linked = 0;
    for (const row of library) {
      const match = matchAgainstIndex(row.name, index);
      db.update(schema.steamLibrary)
        .set({
          mediaItemId: match?.mediaItemId ?? null,
          matchConfidence: match?.confidence ?? null,
        })
        .where(eq(schema.steamLibrary.appId, row.appId))
        .run();
      if (match) linked += 1;
    }
    return linked;
  });

  return rebuild();
}
