import type { MediaStatus, MediaType } from "../db/schema";
import { parseDate } from "./normalize";

export function typeLabel(mediaType: MediaType): string {
  switch (mediaType) {
    case "game":
      return "Game";
    case "book":
      return "Book";
    case "movie":
      return "Movie";
    case "show":
      return "TV show";
    case "boardgame":
      return "Board game";
    case "theater":
      return "Theater";
    default: {
      const exhaustive: never = mediaType;
      return exhaustive;
    }
  }
}

export function collectionLabel(mediaType: MediaType): string {
  switch (mediaType) {
    case "game":
      return "Games";
    case "book":
      return "Books";
    case "movie":
      return "Movies";
    case "show":
      return "TV shows";
    case "boardgame":
      return "Board games";
    case "theater":
      return "Theater";
    default: {
      const exhaustive: never = mediaType;
      return exhaustive;
    }
  }
}

export function statusLabel(status: string): string {
  switch (status as MediaStatus) {
    case "playing":
      return "Playing";
    case "watching":
      return "In progress";
    case "reading":
      return "Reading";
    case "completed":
      return "Completed";
    case "backlog":
      return "Backlog";
    case "retired":
      return "Retired";
    case "watchlist":
      return "Watchlist";
    default:
      return status;
  }
}

export function formatStamp(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatDay(value: string | null | undefined): string | null {
  return parseDate(value);
}

export function sourceLabel(source: string): string {
  switch (source) {
    case "hltb":
      return "HowLongToBeat";
    case "exophase":
      return "Exophase";
    case "trakt":
      return "Trakt";
    case "goodreads":
      return "Goodreads";
    case "bgg":
      return "BoardGameGeek";
    case "tiyatrolar":
      return "tiyatrolar.com.tr";
    case "steam":
      return "Steam";
    case "manual":
      return "Manual";
    default:
      return source;
  }
}

const COUNTRY_NAMES: Record<string, string> = {
  us: "United States",
  gb: "United Kingdom",
  uk: "United Kingdom",
  tr: "Turkey",
  jp: "Japan",
  kr: "South Korea",
  fr: "France",
  de: "Germany",
  ca: "Canada",
  au: "Australia",
  es: "Spain",
  it: "Italy",
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  tr: "Turkish",
  ja: "Japanese",
  ko: "Korean",
  fr: "French",
  de: "German",
  es: "Spanish",
  it: "Italian",
};

export function countryName(value: string | null | undefined): string | null {
  if (!value) return null;
  return COUNTRY_NAMES[value.toLowerCase()] ?? value.toUpperCase();
}

export function languageName(value: string | null | undefined): string | null {
  if (!value) return null;
  return LANGUAGE_NAMES[value.toLowerCase()] ?? value.toUpperCase();
}

export function formatVotes(value: number | null | undefined): string | null {
  if (value == null || value <= 0) return null;
  return new Intl.NumberFormat("en-US").format(value);
}

export function formatCommunityRating(value: number | null | undefined): string | null {
  if (value == null || value <= 0) return null;
  return value > 10 ? String(Math.round(value)) : value.toFixed(1);
}

export function formatMinutes(minutes: number | null | undefined): string | null {
  if (minutes == null || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}
