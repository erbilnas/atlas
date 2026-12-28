import { and, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import { config } from "./config";
import {
  compactDetails,
  detailsFromSourceRaw,
  emptyDetails,
  mergeDetails,
  parseDetailsJson,
  serializeDetails,
  type MediaDetails,
  type PersonCredit,
} from "./details";
import { getValidTraktAccessToken } from "./oauth-tokens";
import { plainText } from "./text";
import {
  hasWatchedEpisodeData,
  overlaySeasonCatalog,
  tvShowWatchStatus,
  type SeasonProgress,
  type TraktSeasonCatalog,
} from "./tv-progress";

const PAGE_TIMEOUT_MS = 2500;
const PAGE_WAIT_MS = 4000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 24;
const BACKFILL_BUDGET = 16;

const inFlight = new Map<number, Promise<void>>();
const requestTimes: number[] = [];

function traktHeaders(accessToken?: string | null): HeadersInit {
  return {
    "Content-Type": "application/json",
    "trakt-api-version": "2",
    "trakt-api-key": config.traktClientId(),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
}

function allowRequest(): boolean {
  const now = Date.now();
  while (requestTimes.length > 0 && now - (requestTimes[0] ?? 0) > RATE_WINDOW_MS) {
    requestTimes.shift();
  }
  if (requestTimes.length >= RATE_MAX) return false;
  requestTimes.push(now);
  return true;
}

export function resetTraktHydrationForTests(): void {
  inFlight.clear();
  requestTimes.length = 0;
}

export function peopleFromPayload(payload: unknown): { cast: PersonCredit[]; crew: PersonCredit[] } {
  const body = payload && typeof payload === "object" ? (payload as { cast?: unknown; crew?: unknown }) : {};
  const cast = Array.isArray(body.cast)
    ? body.cast
        .map((entry) => {
          const row = entry as { person?: { name?: string }; characters?: string[]; character?: string };
          const name = plainText(row.person?.name);
          if (!name) return null;
          const role = plainText(row.characters?.[0] ?? row.character);
          return { name, role };
        })
        .filter((entry): entry is PersonCredit => Boolean(entry))
        .slice(0, 8)
    : [];
  const crewRoot = body.crew && typeof body.crew === "object" ? (body.crew as Record<string, unknown>) : {};
  const crew: PersonCredit[] = [];
  for (const department of ["created by", "directing", "writing"]) {
    const members = crewRoot[department];
    if (!Array.isArray(members)) continue;
    for (const member of members) {
      const row = member as { person?: { name?: string }; jobs?: string[]; job?: string };
      const name = plainText(row.person?.name);
      if (!name) continue;
      crew.push({ name, role: plainText(row.jobs?.[0] ?? row.job ?? department) });
      if (crew.length >= 6) return { cast, crew };
    }
  }
  return { cast, crew };
}

function needsPeople(details: MediaDetails | null): boolean {
  return !details?.peopleFetchedAt && !details?.peopleMissing;
}

function needsSeasons(mediaType: string, details: MediaDetails | null): boolean {
  return mediaType === "show" && !details?.seasonsFetchedAt && !details?.seasonsMissing;
}

async function traktGet(url: string, accessToken: string | null): Promise<{ status: number; body: unknown }> {
  if (!allowRequest()) return { status: 429, body: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers: traktHeaders(accessToken), signal: controller.signal });
    if (response.status === 404) return { status: 404, body: null };
    if (!response.ok) return { status: response.status, body: null };
    return { status: response.status, body: await response.json() };
  } catch {
    return { status: 0, body: null };
  } finally {
    clearTimeout(timer);
  }
}

type HydrationState = {
  item: typeof schema.mediaItems.$inferSelect;
  source: typeof schema.sourceRecords.$inferSelect;
  details: MediaDetails;
  rawDetails: MediaDetails | null;
  watchedSeasons: SeasonProgress[];
};

function readHydrationState(mediaItemId: number): HydrationState | null {
  const db = getDb();
  const item = db.select().from(schema.mediaItems).where(eq(schema.mediaItems.id, mediaItemId)).get();
  if (!item || (item.mediaType !== "movie" && item.mediaType !== "show")) return null;
  const source = db
    .select()
    .from(schema.sourceRecords)
    .where(and(eq(schema.sourceRecords.mediaItemId, mediaItemId), eq(schema.sourceRecords.source, "trakt")))
    .get();
  if (!source) return null;
  const rawDetails = detailsFromSourceRaw("trakt", source.rawJson);
  const stored = parseDetailsJson(item.detailsJson);
  const details = mergeDetails(rawDetails, stored) ?? stored ?? rawDetails ?? emptyDetails();
  return {
    item,
    source,
    details,
    rawDetails,
    watchedSeasons: rawDetails?.seasons ?? [],
  };
}

function persistHydration(
  mediaItemId: number,
  patch: MediaDetails,
  catalog: TraktSeasonCatalog[] | null,
): void {
  const latest = readHydrationState(mediaItemId);
  if (!latest) return;
  const db = getDb();
  let details = mergeDetails(latest.details, patch) ?? latest.details;
  details = compactDetails({
    ...details,
    peopleMissing: latest.details.peopleMissing || details.peopleMissing,
    seasonsMissing: latest.details.seasonsMissing || details.seasonsMissing,
  });

  let nextStatus = latest.item.status;
  let nextCompletedAt = latest.item.completedAt;
  if (catalog) {
    const progress = overlaySeasonCatalog(latest.watchedSeasons, catalog);
    details =
      mergeDetails(
        details,
        compactDetails({
          ...emptyDetails(),
          airedEpisodes: progress.airedEpisodes,
          watchedEpisodes: progress.watchedEpisodes,
          remainingEpisodes: progress.remainingEpisodes,
          seasons: progress.seasons,
          seasonsFetchedAt: new Date().toISOString(),
        }),
      ) ?? details;
    if (hasWatchedEpisodeData(latest.watchedSeasons)) {
      nextStatus = tvShowWatchStatus({
        airedEpisodes: progress.airedEpisodes,
        watchedRegular: progress.watchedEpisodes,
        hasProgress: true,
      });
      nextCompletedAt = nextStatus === "completed" ? details.lastWatchedAt ?? latest.item.completedAt : null;
    }
  }

  db.update(schema.mediaItems)
    .set({
      status: nextStatus,
      completedAt: nextCompletedAt,
      detailsJson: serializeDetails(details),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.mediaItems.id, mediaItemId))
    .run();
  if (nextStatus !== latest.item.status) {
    db.update(schema.sourceRecords)
      .set({ status: nextStatus })
      .where(eq(schema.sourceRecords.id, latest.source.id))
      .run();
  }
}

async function hydrateNow(mediaItemId: number): Promise<void> {
  try {
    if (!config.traktClientId()) return;
    const start = readHydrationState(mediaItemId);
    if (!start) return;
    if (!needsPeople(start.details) && !needsSeasons(start.item.mediaType, start.details)) return;

    const accessToken = await getValidTraktAccessToken();
    const id = start.source.externalId.split(":")[1];
    if (!id) return;
    const kind = start.item.mediaType === "show" ? "shows" : "movies";
    const slugOrId = (() => {
      try {
        const raw = start.source.rawJson
          ? (JSON.parse(start.source.rawJson) as {
              item?: { movie?: { ids?: { slug?: string } }; show?: { ids?: { slug?: string } } };
            })
          : null;
        return raw?.item?.movie?.ids?.slug ?? raw?.item?.show?.ids?.slug ?? id;
      } catch {
        return id;
      }
    })();

    let patch = emptyDetails();
    let catalog: TraktSeasonCatalog[] | null = null;

    if (needsPeople(start.details)) {
      const people = await traktGet(`https://api.trakt.tv/${kind}/${slugOrId}/people`, accessToken);
      if (people.status === 404) {
        patch = compactDetails({ ...patch, peopleMissing: true });
      } else if (people.status === 200) {
        const credits = peopleFromPayload(people.body);
        patch = compactDetails({
          ...patch,
          cast: credits.cast,
          crew: credits.crew,
          peopleFetchedAt: new Date().toISOString(),
        });
      }
    }

    if (needsSeasons(start.item.mediaType, start.details)) {
      const seasons = await traktGet(
        `https://api.trakt.tv/shows/${slugOrId}/seasons?extended=full,episodes`,
        accessToken,
      );
      if (seasons.status === 404) {
        patch = compactDetails({ ...patch, seasonsMissing: true });
      } else if (seasons.status === 200 && Array.isArray(seasons.body)) {
        catalog = seasons.body as TraktSeasonCatalog[];
      }
    }

    persistHydration(mediaItemId, patch, catalog);
  } catch {
    // Item pages must still render if token refresh or the write path fails.
  }
}

export async function hydrateTraktItem(mediaItemId: number): Promise<void> {
  try {
    const existing = inFlight.get(mediaItemId);
    if (existing) {
      await existing;
      return;
    }
    const work = hydrateNow(mediaItemId)
      .catch(() => undefined)
      .finally(() => {
        inFlight.delete(mediaItemId);
      });
    inFlight.set(mediaItemId, work);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        work,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, PAGE_WAIT_MS);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch {
    // Keep the item page available even if hydration rejects after the wait.
  }
}

export async function backfillTraktDetails(budget = BACKFILL_BUDGET): Promise<number> {
  if (!config.traktClientId()) return 0;
  const db = getDb();
  const items = db
    .select()
    .from(schema.mediaItems)
    .all()
    .filter((item) => item.primarySource === "trakt" && (item.mediaType === "movie" || item.mediaType === "show"))
    .sort((left, right) => {
      const rank = (item: typeof left) => (item.mediaType === "show" && item.status === "watching" ? 0 : item.mediaType === "show" ? 1 : 2);
      return rank(left) - rank(right);
    });

  let used = 0;
  for (const item of items) {
    if (used >= budget) break;
    const details = parseDetailsJson(item.detailsJson);
    const people = needsPeople(details);
    const seasons = needsSeasons(item.mediaType, details);
    if (!people && !seasons) continue;
    const before = requestTimes.length;
    await hydrateTraktItem(item.id);
    used += Math.max(requestTimes.length - before, people || seasons ? 1 : 0);
  }
  return used;
}
