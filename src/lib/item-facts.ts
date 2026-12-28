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

export type SourceLink = {
  source: string;
  name: string;
  href: string | null;
  fallback: string | null;
};

export type ItemFacts = {
  personal: FactCell[];
  sources: SourceLink[];
  details: FactCell[];
  playstyles: FactCell[];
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
  steamPlaytimes?: number[];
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

export function achievementSummary(details: MediaDetails | null): string | null {
  if (!details) return null;
  const awards =
    details.earnedAwards != null && details.totalAwards != null
      ? `${details.earnedAwards}/${details.totalAwards}`
      : null;
  const percent = details.achievementPercent != null ? `${details.achievementPercent}%` : null;
  if (awards && percent) return `${awards} · ${percent}`;
  return awards ?? percent;
}

function playersValue(details: MediaDetails | null): string | null {
  if (!details) return null;
  if (details.minPlayers && details.maxPlayers) return `${details.minPlayers}–${details.maxPlayers}`;
  return present(details.maxPlayers);
}

function gameTypeValue(value: string | null | undefined): string | null {
  if (!value || value.trim().toLowerCase() === "game") return null;
  if (value.trim().toLowerCase() === "dlc") return "DLC";
  return titleCaseLabel(value);
}

export function buildItemFacts(input: ItemFactInput): ItemFacts {
  const details = input.details;
  const personal: FactCell[] = [];
  const catalog: FactCell[] = [];
  const playstyles: FactCell[] = [];

  addFact(personal, "My rating", input.rating ?? details?.userRating);
  addFact(personal, "Playtime", formatMinutes(input.playtimeMinutes));
  for (const minutes of input.steamPlaytimes ?? []) {
    addFact(personal, "Steam playtime", formatMinutes(minutes) ?? "Unplayed");
  }
  addFact(personal, "Plays", positive(details?.plays ?? details?.playCount));
  addFact(personal, "Last watched", formatDay(details?.lastWatchedAt));
  addFact(personal, "Last played", formatDay(details?.lastPlayedAt));
  addFact(personal, "Date read", formatDay(details?.dateRead));
  addFact(personal, "Read count", positive(details?.readCount));
  if (!input.hasSeasonProgress) addFact(personal, "Episodes", episodeValue(details));
  addFact(personal, "Started", formatDay(input.startedAt));
  if (input.primarySource !== "trakt") {
    addFact(personal, "Date added", formatDay(details?.dateAdded ?? input.addedAt));
  }
  addFact(personal, "Shelves", details?.bookshelves);
  addFact(personal, "Owned copies", positive(details?.ownedCopies));
  if (!input.hasAchievementsTable) addFact(personal, "Achievements", achievementSummary(details));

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
  addFact(catalog, "Game type", gameTypeValue(details?.gameType));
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
  if (!duplicateBggRating) addFact(catalog, "Community rating", communityRatingValue(details));
  if (duplicateBggRating || !communityRating) addFact(catalog, "Votes", formatVotes(details?.votes));
  addFact(catalog, "Community score", positive(details?.communityScore));
  addFact(catalog, "All playstyles avg", formatMinutes(details?.communityPlaytimeMinutes));
  addFact(catalog, "Main + extras avg", formatMinutes(details?.communityPlusMinutes));
  addFact(catalog, "BGG average", bggAverage);
  addFact(catalog, "BGG rank", details?.rank);

  addFact(playstyles, "Main story", formatMinutes(details?.playtimeMainMinutes));
  addFact(playstyles, "Main + extras", formatMinutes(details?.playtimeExtrasMinutes));
  addFact(playstyles, "Completionist", formatMinutes(details?.playtimeCompletionistMinutes));
  addFact(playstyles, "Co-op invested", formatMinutes(details?.playtimeCoopMinutes));
  addFact(playstyles, "Multiplayer invested", formatMinutes(details?.playtimeMultiplayerMinutes));

  return {
    personal,
    sources: input.sources.map((source) => ({
      source: source.source,
      name: sourceLabel(source.source),
      href: source.externalUrl,
      fallback: source.externalUrl ? null : source.externalId,
    })),
    details: catalog,
    playstyles,
  };
}
