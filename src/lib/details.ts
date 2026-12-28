import type { SeasonProgress, ShowProgress } from "./tv-progress";
import { unwrapGoodreadsValue } from "./csv";
import { parseDate } from "./normalize";
import { plainText } from "./text";

export type PersonCredit = {
  name: string;
  role: string | null;
};

export type PlayLog = {
  date: string | null;
  quantity: number;
};

export type MediaDetails = {
  overview: string | null;
  genres: string[];
  runtimeMinutes: number | null;
  network: string | null;
  certification: string | null;
  country: string | null;
  language: string | null;
  trailer: string | null;
  communityRating: number | null;
  votes: number | null;
  releaseDate: string | null;
  airStatus: string | null;
  plays: number | null;
  lastWatchedAt: string | null;
  airedEpisodes: number | null;
  watchedEpisodes: number | null;
  remainingEpisodes: number | null;
  seasons: SeasonProgress[];
  cast: PersonCredit[];
  crew: PersonCredit[];
  peopleFetchedAt: string | null;
  peoplePrincipalAt: string | null;
  seasonsFetchedAt: string | null;
  overviewFetchedAt: string | null;
  lastUpdatedAt: string | null;
  bulkAiredEpisodes: number | null;
  peopleMissing: boolean;
  seasonsMissing: boolean;
  overviewMissing: boolean;
  platform: string | null;
  storefront: string | null;
  playCount: number | null;
  playtimeMainMinutes: number | null;
  playtimeExtrasMinutes: number | null;
  playtimeCompletionistMinutes: number | null;
  playtimeCoopMinutes: number | null;
  playtimeMultiplayerMinutes: number | null;
  communityPlaytimeMinutes: number | null;
  communityPlusMinutes: number | null;
  communityScore: number | null;
  gameType: string | null;
  authors: string | null;
  isbn: string | null;
  publisher: string | null;
  binding: string | null;
  pages: number | null;
  yearPublished: number | null;
  originalYear: number | null;
  dateRead: string | null;
  dateAdded: string | null;
  bookshelves: string | null;
  review: string | null;
  readCount: number | null;
  ownedCopies: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  minPlaytime: number | null;
  maxPlaytime: number | null;
  playingTime: number | null;
  communityAverage: number | null;
  weight: number | null;
  rank: number | null;
  playLog: PlayLog[];
  userRating: number | null;
  venue: string | null;
  earnedAwards: number | null;
  totalAwards: number | null;
  achievementPercent: number | null;
  earnedBronze: number | null;
  earnedSilver: number | null;
  earnedGold: number | null;
  earnedPlatinum: number | null;
  lastPlayedAt: string | null;
};

export function emptyDetails(): MediaDetails {
  return {
    overview: null,
    genres: [],
    runtimeMinutes: null,
    network: null,
    certification: null,
    country: null,
    language: null,
    trailer: null,
    communityRating: null,
    votes: null,
    releaseDate: null,
    airStatus: null,
    plays: null,
    lastWatchedAt: null,
    airedEpisodes: null,
    watchedEpisodes: null,
    remainingEpisodes: null,
    seasons: [],
    cast: [],
    crew: [],
    peopleFetchedAt: null,
    peoplePrincipalAt: null,
    seasonsFetchedAt: null,
    overviewFetchedAt: null,
    lastUpdatedAt: null,
    bulkAiredEpisodes: null,
    peopleMissing: false,
    seasonsMissing: false,
    overviewMissing: false,
    platform: null,
    storefront: null,
    playCount: null,
    playtimeMainMinutes: null,
    playtimeExtrasMinutes: null,
    playtimeCompletionistMinutes: null,
    playtimeCoopMinutes: null,
    playtimeMultiplayerMinutes: null,
    communityPlaytimeMinutes: null,
    communityPlusMinutes: null,
    communityScore: null,
    gameType: null,
    authors: null,
    isbn: null,
    publisher: null,
    binding: null,
    pages: null,
    yearPublished: null,
    originalYear: null,
    dateRead: null,
    dateAdded: null,
    bookshelves: null,
    review: null,
    readCount: null,
    ownedCopies: null,
    minPlayers: null,
    maxPlayers: null,
    minPlaytime: null,
    maxPlaytime: null,
    playingTime: null,
    communityAverage: null,
    weight: null,
    rank: null,
    playLog: [],
    userRating: null,
    venue: null,
    earnedAwards: null,
    totalAwards: null,
    achievementPercent: null,
    earnedBronze: null,
    earnedSilver: null,
    earnedGold: null,
    earnedPlatinum: null,
    lastPlayedAt: null,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function parseDetailsJson(value: string | null | undefined): MediaDetails | null {
  if (!value) return null;
  try {
    const parsed = asRecord(JSON.parse(value));
    if (!parsed) return null;
    return normalizeDetails(parsed);
  } catch {
    return null;
  }
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? plainText(value) : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => stringOrNull(entry)).filter((entry): entry is string => Boolean(entry));
}

function people(value: unknown): PersonCredit[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      const row = asRecord(entry);
      if (!row) return null;
      const name = stringOrNull(row.name);
      if (!name) return null;
      return { name, role: stringOrNull(row.role) };
    })
    .filter((entry): entry is PersonCredit => Boolean(entry));
}

const PRINCIPAL_CREW_ROLES = new Set([
  "director",
  "creator",
  "created by",
  "writer",
  "writers",
  "screenplay",
  "story",
  "novel",
  "book",
  "comic book",
  "author",
  "teleplay",
  "original story",
  "original novel",
  "source material",
  "composer",
  "original music composer",
  "music",
  "director of photography",
  "cinematographer",
]);

export function isPrincipalCrewRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return PRINCIPAL_CREW_ROLES.has(role.trim().toLowerCase());
}

const CREW_ROLE_RANK: Record<string, number> = {
  director: 0,
  creator: 0,
  "created by": 0,
  screenplay: 1,
  writer: 1,
  writers: 1,
  story: 1,
  teleplay: 1,
  "original story": 1,
  novel: 2,
  book: 2,
  "comic book": 2,
  author: 2,
  "original novel": 2,
  "source material": 2,
  composer: 3,
  "original music composer": 3,
  music: 3,
  "director of photography": 3,
  cinematographer: 3,
};

export function crewRoleRank(role: string | null | undefined): number {
  if (!role) return 99;
  return CREW_ROLE_RANK[role.trim().toLowerCase()] ?? 99;
}

export function principalCrew(crew: PersonCredit[], limit = 8): PersonCredit[] {
  const byName = new Map<string, { name: string; role: string }>();
  for (const person of crew) {
    if (!isPrincipalCrewRole(person.role) || !person.role) continue;
    const key = person.name.toLowerCase();
    const existing = byName.get(key);
    if (!existing || crewRoleRank(person.role) < crewRoleRank(existing.role)) {
      byName.set(key, { name: person.name, role: person.role });
    }
  }
  return [...byName.values()]
    .sort((left, right) => crewRoleRank(left.role) - crewRoleRank(right.role) || left.name.localeCompare(right.name))
    .slice(0, limit);
}

function seasons(value: unknown): SeasonProgress[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      const row = asRecord(entry);
      if (!row || typeof row.number !== "number") return null;
      const episodes = Array.isArray(row.episodes)
        ? row.episodes
            .map((episode) => {
              const item = asRecord(episode);
              if (!item || typeof item.number !== "number") return null;
              return {
                number: item.number,
                watched: Boolean(item.watched),
                title: stringOrNull(item.title),
              };
            })
            .filter((episode): episode is SeasonProgress["episodes"][number] => Boolean(episode))
        : [];
      return {
        number: row.number,
        watched: numberOrNull(row.watched) ?? episodes.filter((episode) => episode.watched).length,
        aired: numberOrNull(row.aired),
        episodes,
      };
    })
    .filter((season): season is SeasonProgress => Boolean(season));
}

function playLog(value: unknown): PlayLog[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      const row = asRecord(entry);
      if (!row) return null;
      const quantity = numberOrNull(row.quantity);
      return { date: stringOrNull(row.date), quantity: quantity && quantity > 0 ? quantity : 1 };
    })
    .filter((entry): entry is PlayLog => Boolean(entry));
}

export function normalizeDetails(input: Record<string, unknown>): MediaDetails {
  const base = emptyDetails();
  return {
    ...base,
    overview: stringOrNull(input.overview),
    genres: stringList(input.genres),
    runtimeMinutes: numberOrNull(input.runtimeMinutes),
    network: stringOrNull(input.network),
    certification: stringOrNull(input.certification),
    country: stringOrNull(input.country),
    language: stringOrNull(input.language),
    trailer: typeof input.trailer === "string" && input.trailer.startsWith("http") ? input.trailer : null,
    communityRating: numberOrNull(input.communityRating),
    votes: numberOrNull(input.votes),
    releaseDate: stringOrNull(input.releaseDate),
    airStatus: stringOrNull(input.airStatus),
    plays: numberOrNull(input.plays),
    lastWatchedAt: stringOrNull(input.lastWatchedAt),
    airedEpisodes: numberOrNull(input.airedEpisodes),
    watchedEpisodes: numberOrNull(input.watchedEpisodes),
    remainingEpisodes: numberOrNull(input.remainingEpisodes),
    seasons: seasons(input.seasons),
    cast: people(input.cast),
    crew: people(input.crew),
    peopleFetchedAt: stringOrNull(input.peopleFetchedAt),
    peoplePrincipalAt: stringOrNull(input.peoplePrincipalAt),
    seasonsFetchedAt: stringOrNull(input.seasonsFetchedAt),
    overviewFetchedAt: stringOrNull(input.overviewFetchedAt),
    lastUpdatedAt: stringOrNull(input.lastUpdatedAt),
    bulkAiredEpisodes: numberOrNull(input.bulkAiredEpisodes),
    peopleMissing: input.peopleMissing === true,
    seasonsMissing: input.seasonsMissing === true,
    overviewMissing: input.overviewMissing === true,
    platform: stringOrNull(input.platform),
    storefront: stringOrNull(input.storefront),
    playCount: numberOrNull(input.playCount),
    playtimeMainMinutes: numberOrNull(input.playtimeMainMinutes),
    playtimeExtrasMinutes: numberOrNull(input.playtimeExtrasMinutes),
    playtimeCompletionistMinutes: numberOrNull(input.playtimeCompletionistMinutes),
    playtimeCoopMinutes: numberOrNull(input.playtimeCoopMinutes),
    playtimeMultiplayerMinutes: numberOrNull(input.playtimeMultiplayerMinutes),
    communityPlaytimeMinutes: numberOrNull(input.communityPlaytimeMinutes),
    communityPlusMinutes: numberOrNull(input.communityPlusMinutes),
    communityScore: numberOrNull(input.communityScore),
    gameType: stringOrNull(input.gameType),
    authors: stringOrNull(input.authors),
    isbn: stringOrNull(input.isbn),
    publisher: stringOrNull(input.publisher),
    binding: stringOrNull(input.binding),
    pages: numberOrNull(input.pages),
    yearPublished: numberOrNull(input.yearPublished),
    originalYear: numberOrNull(input.originalYear),
    dateRead: stringOrNull(input.dateRead),
    dateAdded: stringOrNull(input.dateAdded),
    bookshelves: stringOrNull(input.bookshelves),
    review: stringOrNull(input.review),
    readCount: numberOrNull(input.readCount),
    ownedCopies: numberOrNull(input.ownedCopies),
    minPlayers: numberOrNull(input.minPlayers),
    maxPlayers: numberOrNull(input.maxPlayers),
    minPlaytime: numberOrNull(input.minPlaytime),
    maxPlaytime: numberOrNull(input.maxPlaytime),
    playingTime: numberOrNull(input.playingTime),
    communityAverage: numberOrNull(input.communityAverage),
    weight: numberOrNull(input.weight),
    rank: numberOrNull(input.rank),
    playLog: playLog(input.playLog),
    userRating: numberOrNull(input.userRating),
    venue: stringOrNull(input.venue),
    earnedAwards: numberOrNull(input.earnedAwards),
    totalAwards: numberOrNull(input.totalAwards),
    achievementPercent: numberOrNull(input.achievementPercent),
    earnedBronze: numberOrNull(input.earnedBronze),
    earnedSilver: numberOrNull(input.earnedSilver),
    earnedGold: numberOrNull(input.earnedGold),
    earnedPlatinum: numberOrNull(input.earnedPlatinum),
    lastPlayedAt: stringOrNull(input.lastPlayedAt),
  };
}

export function compactDetails(details: MediaDetails): MediaDetails {
  const compact = emptyDetails();
  for (const key of Object.keys(compact) as Array<keyof MediaDetails>) {
    const value = details[key];
    if (Array.isArray(value)) {
      if (value.length > 0) {
        Object.assign(compact, { [key]: value });
      }
      continue;
    }
    if (typeof value === "boolean") {
      if (value) Object.assign(compact, { [key]: true });
      continue;
    }
    if (value != null && value !== "") {
      Object.assign(compact, { [key]: value });
    }
  }
  return compact;
}

export function detailsFromShowProgress(
  progress: ShowProgress,
  extra: Partial<MediaDetails> = {},
): MediaDetails {
  return compactDetails({
    ...emptyDetails(),
    ...extra,
    airedEpisodes: progress.airedEpisodes,
    watchedEpisodes: progress.watchedEpisodes,
    remainingEpisodes: progress.remainingEpisodes,
    seasons: progress.seasons,
  });
}

function mergeDefined(base: MediaDetails, patch: Partial<MediaDetails>): MediaDetails {
  const next = { ...base };
  for (const key of Object.keys(patch) as Array<keyof MediaDetails>) {
    const value = patch[key];
    if (value == null) continue;
    if (value === false) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    Object.assign(next, { [key]: value });
  }
  return next;
}

export function mergeDetails(base: MediaDetails | null, patch: MediaDetails | null): MediaDetails | null {
  if (!base) return patch;
  if (!patch) return base;
  return compactDetails(mergeDefined(base, patch));
}

function csvString(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (typeof value !== "string") return null;
  const unwrapped = unwrapGoodreadsValue(value);
  return unwrapped ? plainText(unwrapped) : null;
}

function csvDate(row: Record<string, unknown>, key: string): string | null {
  const value = csvString(row, key);
  return parseDate(value?.replaceAll("/", "-"));
}

function csvNumber(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function detailsFromSourceRaw(source: string, rawJson: string | null): MediaDetails | null {
  if (!rawJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const record = asRecord(parsed);
  if (!record) return null;

  if (source === "hltb") return detailsFromHltb(record);
  if (source === "goodreads") return detailsFromGoodreads(record);
  if (source === "bgg") return detailsFromBgg(record);
  if (source === "tiyatrolar") return detailsFromTheater(record);
  if (source === "trakt") return detailsFromTraktRaw(record);
  return null;
}

function minutesFromSeconds(value: unknown): number | null {
  const seconds = numberOrNull(value);
  if (seconds == null || seconds <= 0) return null;
  return Math.round(seconds / 60);
}

function detailsFromHltb(game: Record<string, unknown>): MediaDetails | null {
  return compactDetails({
    ...emptyDetails(),
    platform: stringOrNull(game.platform),
    storefront: stringOrNull(game.play_storefront),
    playCount: numberOrNull(game.play_count),
    playtimeMainMinutes: minutesFromSeconds(game.comp_main),
    playtimeExtrasMinutes: minutesFromSeconds(game.comp_plus),
    playtimeCompletionistMinutes: minutesFromSeconds(game.comp_100),
    playtimeCoopMinutes: minutesFromSeconds(game.invested_co),
    playtimeMultiplayerMinutes: minutesFromSeconds(game.invested_mp),
    communityPlaytimeMinutes: minutesFromSeconds(game.comp_all),
    communityPlusMinutes: minutesFromSeconds(game.comp_plus_g),
    communityScore: numberOrNull(game.review_score_g),
    gameType: stringOrNull(game.game_type),
    review: stringOrNull(game.review_notes),
    releaseDate: stringOrNull(game.release_world),
    userRating: numberOrNull(game.review_score),
    dateAdded: parseDate(typeof game.date_added === "string" ? game.date_added : null),
  });
}

function detailsFromGoodreads(record: Record<string, unknown>): MediaDetails | null {
  const row = asRecord(record.raw) ?? record;
  const shelves = [csvString(row, "Bookshelves"), csvString(row, "Exclusive Shelf")].filter(Boolean).join(" · ");
  return compactDetails({
    ...emptyDetails(),
    authors: [csvString(row, "Author"), csvString(row, "Additional Authors")].filter(Boolean).join(", ") || null,
    isbn: csvString(row, "ISBN13") ?? csvString(row, "ISBN"),
    publisher: csvString(row, "Publisher"),
    binding: csvString(row, "Binding"),
    pages: numberOrNull(record.pages) ?? csvNumber(row, "Number of Pages"),
    yearPublished: csvNumber(row, "Year Published"),
    originalYear: csvNumber(row, "Original Publication Year"),
    dateRead: csvDate(row, "Date Read"),
    dateAdded: csvDate(row, "Date Added"),
    bookshelves: shelves || null,
    review: stringOrNull(record.review) ?? csvString(row, "My Review"),
    readCount: csvNumber(row, "Read Count"),
    ownedCopies: csvNumber(row, "Owned Copies"),
    userRating: csvNumber(row, "My Rating"),
  });
}

function detailsFromBgg(record: Record<string, unknown>): MediaDetails | null {
  const game = asRecord(record.game) ?? record;
  const plays = Array.isArray(record.plays) ? record.plays : [];
  return compactDetails({
    ...emptyDetails(),
    playCount: numberOrNull(game.playCount),
    communityRating: numberOrNull(game.communityAverage),
    communityAverage: numberOrNull(game.communityAverage),
    minPlayers: numberOrNull(game.minPlayers),
    maxPlayers: numberOrNull(game.maxPlayers),
    minPlaytime: numberOrNull(game.minPlaytime),
    maxPlaytime: numberOrNull(game.maxPlaytime),
    playingTime: numberOrNull(game.playingTime),
    weight: numberOrNull(game.weight),
    rank: numberOrNull(game.rank),
    overview: stringOrNull(game.description),
    publisher: stringOrNull(game.publisher),
    genres: stringList(game.genres),
    playLog: plays
      .map((entry) => {
        const play = asRecord(entry);
        if (!play) return null;
        return { date: stringOrNull(play.date), quantity: numberOrNull(play.quantity) ?? 1 };
      })
      .filter((entry): entry is PlayLog => Boolean(entry)),
  });
}

function detailsFromTheater(record: Record<string, unknown>): MediaDetails | null {
  return compactDetails({
    ...emptyDetails(),
    userRating: numberOrNull(record.userRating),
    communityRating: numberOrNull(record.communityRating),
    overview: stringOrNull(record.overview),
    genres: stringList(record.genres),
  });
}

function detailsFromTraktRaw(record: Record<string, unknown>): MediaDetails | null {
  const item = asRecord(record.item) ?? record;
  const media = asRecord(item.movie) ?? asRecord(item.show) ?? asRecord(item);
  if (!media) return null;
  const seasonsRaw = Array.isArray(item.seasons) ? item.seasons : [];
  const seasons: SeasonProgress[] = seasonsRaw
    .map((season) => {
      const row = asRecord(season);
      if (!row || typeof row.number !== "number") return null;
      const episodes = Array.isArray(row.episodes)
        ? row.episodes
            .map((episode) => {
              const entry = asRecord(episode);
              if (!entry || typeof entry.number !== "number") return null;
              return { number: entry.number, watched: true, title: stringOrNull(entry.title) };
            })
            .filter((episode): episode is SeasonProgress["episodes"][number] => Boolean(episode))
        : [];
      return {
        number: row.number,
        watched: episodes.length,
        aired: null as number | null,
        episodes,
      };
    })
    .filter((season): season is SeasonProgress => Boolean(season));
  const watchedEpisodes = seasons
    .filter((season) => season.number !== 0)
    .reduce((sum, season) => sum + season.watched, 0);
  const aired = numberOrNull(media.aired_episodes);
  return compactDetails({
    ...emptyDetails(),
    overview: stringOrNull(media.overview),
    genres: stringList(media.genres),
    runtimeMinutes: numberOrNull(media.runtime),
    network: stringOrNull(media.network),
    certification: stringOrNull(media.certification),
    country: stringOrNull(media.country),
    language: stringOrNull(media.language),
    trailer: typeof media.trailer === "string" && media.trailer.startsWith("http") ? media.trailer : null,
    communityRating: numberOrNull(media.rating),
    votes: numberOrNull(media.votes),
    releaseDate: stringOrNull(media.released) ?? stringOrNull(media.first_aired),
    airStatus: stringOrNull(media.status),
    plays: numberOrNull(item.plays),
    lastWatchedAt: stringOrNull(item.last_watched_at),
    lastUpdatedAt: stringOrNull(item.last_updated_at) ?? stringOrNull(media.updated_at),
    airedEpisodes: aired,
    bulkAiredEpisodes: aired,
    watchedEpisodes: watchedEpisodes || numberOrNull(record.episodeCount),
    remainingEpisodes: aired != null && watchedEpisodes ? Math.max(aired - watchedEpisodes, 0) : null,
    seasons,
  });
}

export function serializeDetails(details: MediaDetails | null): string | null {
  if (!details) return null;
  const compact = compactDetails(details);
  const hasValue = Object.values(compact).some((value) => (Array.isArray(value) ? value.length > 0 : value != null));
  return hasValue ? JSON.stringify(compact) : null;
}
