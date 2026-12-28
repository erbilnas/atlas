import type { MediaType } from "../db/schema";
import type { MediaDetails } from "./details";
import {
  countryName,
  formatCommunityRating,
  formatDay,
  formatMinutes,
  formatVotes,
  languageName,
  sourceLabel,
} from "./labels";
import { titleCaseLabel } from "./text";

export type FactCell = {
  label: string;
  value: string;
};

export type FactGroup = {
  title: string;
  facts: FactCell[];
};

export type SourceLink = {
  source: string;
  name: string;
  href: string | null;
  fallback: string | null;
};

export type ItemFacts = {
  personal: FactCell[];
  sources: SourceLink[];
  groups: FactGroup[];
};

export type ItemFactInput = {
  mediaType: MediaType;
  primarySource: string;
  subtitle: string | null;
  releaseYear: number | null;
  startedAt: string | null;
  addedAt: string | null;
  rating: number | null;
  playtimeMinutes: number | null;
  details: MediaDetails | null;
  sources: Array<{
    source: string;
    externalUrl: string | null;
    externalId: string;
    platform: string | null;
    storefront: string | null;
  }>;
  hasSeasonProgress: boolean;
  hasAchievementsTable: boolean;
};

function present(value: string | number | null | undefined): string | null {
  if (value == null || value === "") return null;
  return String(value);
}

function positive(value: number | null | undefined): number | null {
  return value != null && value > 0 ? value : null;
}

function addFact(facts: FactCell[], label: string, value: string | number | null | undefined) {
  const text = present(value);
  if (text == null) return;
  facts.push({ label, value: text });
}

function communityRatingValue(details: MediaDetails | null): string | null {
  const rating = formatCommunityRating(details?.communityRating);
  const votes = formatVotes(details?.votes);
  if (rating && votes) return `${rating} · ${votes} votes`;
  return rating;
}

function episodeValue(details: MediaDetails | null): string | null {
  if (!details) return null;
  const watched = details.watchedEpisodes;
  const aired = details.airedEpisodes;
  const left = details.remainingEpisodes;
  if (watched == null && aired == null && left == null) return null;
  const parts: string[] = [];
  if (watched != null && aired != null) parts.push(`${watched} / ${aired} aired`);
  else {
    if (watched != null) parts.push(`${watched} watched`);
    if (aired != null) parts.push(`${aired} aired`);
  }
  if (left != null) parts.push(`${left} left`);
  return parts.join(" · ");
}

function achievementValue(details: MediaDetails | null): FactCell | null {
  if (!details) return null;
  const awards =
    details.earnedAwards != null && details.totalAwards != null
      ? `${details.earnedAwards}/${details.totalAwards}`
      : null;
  const percent = details.achievementPercent != null ? `${details.achievementPercent}%` : null;
  if (awards && percent) return { label: "Achievements", value: `${awards} · ${percent}` };
  if (awards) return { label: "Awards", value: awards };
  if (percent) return { label: "Achievements", value: percent };
  return null;
}

function playersValue(details: MediaDetails | null): string | null {
  if (!details) return null;
  if (details.minPlayers && details.maxPlayers) return `${details.minPlayers}–${details.maxPlayers}`;
  return present(details.maxPlayers);
}

function personalKeys(mediaType: MediaType): Set<string> {
  switch (mediaType) {
    case "game":
      return new Set(["playtime", "lastPlayed", "plays"]);
    case "movie":
      return new Set(["lastWatched", "plays"]);
    case "show":
      return new Set(["lastWatched", "plays", "episodes"]);
    case "book":
      return new Set(["dateRead", "readCount"]);
    case "boardgame":
      return new Set(["plays"]);
    case "theater":
      return new Set(["dateAdded"]);
    default: {
      const exhaustive: never = mediaType;
      return exhaustive;
    }
  }
}

export function buildItemFacts(input: ItemFactInput): ItemFacts {
  const details = input.details;
  const personal: FactCell[] = [];
  const activity: FactCell[] = [];
  const catalog: FactCell[] = [];
  const community: FactCell[] = [];
  const playtime: FactCell[] = [];
  const primary = personalKeys(input.mediaType);

  addFact(personal, "My rating", input.rating ?? details?.userRating);

  const playtimeLabel = formatMinutes(input.playtimeMinutes);
  const plays = positive(details?.plays ?? details?.playCount);
  const lastWatched = formatDay(details?.lastWatchedAt);
  const lastPlayed = formatDay(details?.lastPlayedAt);
  const dateRead = formatDay(details?.dateRead);
  const readCount = positive(details?.readCount);
  const dateAdded =
    input.primarySource !== "trakt" ? formatDay(details?.dateAdded ?? input.addedAt) : null;
  const episodes = input.hasSeasonProgress ? null : episodeValue(details);

  const place = (key: string, label: string, value: string | number | null | undefined) => {
    addFact(primary.has(key) ? personal : activity, label, value);
  };

  place("playtime", "Playtime", playtimeLabel);
  place("plays", "Plays", plays);
  place("lastWatched", "Last watched", lastWatched);
  place("lastPlayed", "Last played", lastPlayed);
  place("dateRead", "Date read", dateRead);
  place("readCount", "Read count", readCount);
  place("dateAdded", "Date added", dateAdded);
  place("episodes", "Episodes", episodes);
  addFact(activity, "Started", formatDay(input.startedAt));
  addFact(activity, "Shelves", details?.bookshelves);
  addFact(activity, "Owned copies", positive(details?.ownedCopies));
  if (!input.hasAchievementsTable) {
    const achievements = achievementValue(details);
    if (achievements) activity.push(achievements);
  }

  if (!details?.releaseDate) addFact(catalog, "Year", input.releaseYear);
  addFact(catalog, "Released", formatDay(details?.releaseDate));
  addFact(catalog, "Runtime", formatMinutes(details?.runtimeMinutes));
  addFact(catalog, "Network", details?.network);
  addFact(catalog, "Air status", titleCaseLabel(details?.airStatus));
  addFact(catalog, "Certification", details?.certification);
  addFact(catalog, "Country", countryName(details?.country));
  addFact(catalog, "Language", languageName(details?.language));
  addFact(catalog, "Platform", details?.platform ?? input.sources[0]?.platform);
  addFact(catalog, "Storefront", details?.storefront ?? input.sources[0]?.storefront);
  addFact(catalog, "Game type", titleCaseLabel(details?.gameType));
  addFact(catalog, "Authors", details?.authors ?? (input.mediaType === "book" ? input.subtitle : null));
  addFact(catalog, "Publisher", details?.publisher);
  addFact(catalog, "Binding", details?.binding);
  addFact(catalog, "ISBN", details?.isbn);
  addFact(catalog, "Pages", details?.pages);
  addFact(catalog, "Published", details?.yearPublished);
  addFact(catalog, "Original year", details?.originalYear);
  addFact(catalog, "Players", playersValue(details));
  addFact(catalog, "Session length", details?.playingTime ? `${details.playingTime} min` : null);
  addFact(catalog, "Weight", details?.weight);

  const bggAverage = formatCommunityRating(details?.communityAverage);
  const communityRating = formatCommunityRating(details?.communityRating);
  const duplicateBggRating = Boolean(bggAverage && communityRating && bggAverage === communityRating);
  if (!duplicateBggRating) addFact(community, "Community rating", communityRatingValue(details));
  if (duplicateBggRating || !communityRating) addFact(community, "Votes", formatVotes(details?.votes));
  addFact(community, "Community score", positive(details?.communityScore));
  addFact(community, "Community time", formatMinutes(details?.communityPlaytimeMinutes));
  addFact(community, "Community extras", formatMinutes(details?.communityPlusMinutes));
  addFact(community, "BGG average", bggAverage);
  addFact(community, "BGG rank", details?.rank);

  addFact(playtime, "Main story", formatMinutes(details?.playtimeMainMinutes));
  addFact(playtime, "Main + extras", formatMinutes(details?.playtimeExtrasMinutes));
  addFact(playtime, "Completionist", formatMinutes(details?.playtimeCompletionistMinutes));
  addFact(playtime, "Co-op", formatMinutes(details?.playtimeCoopMinutes));
  addFact(playtime, "Multiplayer", formatMinutes(details?.playtimeMultiplayerMinutes));

  const groups: FactGroup[] = [];
  if (catalog.length > 0) groups.push({ title: "Details", facts: catalog });
  if (playtime.length > 0) groups.push({ title: "Playtime", facts: playtime });
  if (community.length > 0) groups.push({ title: "Community", facts: community });
  if (activity.length > 0) groups.push({ title: "Activity", facts: activity });

  return {
    personal,
    sources: input.sources.map((source) => ({
      source: source.source,
      name: sourceLabel(source.source),
      href: source.externalUrl,
      fallback: source.externalUrl ? null : source.externalId,
    })),
    groups,
  };
}
