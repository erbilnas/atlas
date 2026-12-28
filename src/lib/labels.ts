import type { MediaStatus, MediaType } from "../db/schema";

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
  return value.replace("T", " ").replace(/\.\d+Z$/, " UTC").replace(/Z$/, " UTC");
}

export function formatMinutes(minutes: number | null | undefined): string | null {
  if (minutes == null || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  if (rest === 0) return `${hours} h`;
  return `${hours} h ${rest} min`;
}
