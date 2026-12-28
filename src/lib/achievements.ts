export type AchievementInput = {
  title: string;
  platform: string | null;
  earnedAwards: number;
  totalAwards: number;
  percent: number;
  earnedBronze: number;
  earnedSilver: number;
  earnedGold: number;
  earnedPlatinum: number;
  lastPlayedAt: string | null;
  completionDate: string | null;
  slug: string | null;
};

export type AchievementGame = AchievementInput & {
  remainingAwards: number;
  complete: boolean;
};

export type PlatformBreakdown = {
  platform: string;
  games: number;
  earnedAwards: number;
  totalAwards: number;
  percent: number;
  completed: number;
};

export type AchievementOverview = {
  games: number;
  earnedAwards: number;
  totalAwards: number;
  percent: number;
  completed: number;
  platinum: number;
  bronze: number;
  silver: number;
  gold: number;
  platforms: PlatformBreakdown[];
  closest: AchievementGame[];
  finished: AchievementGame[];
};

export const CLOSEST_LIMIT = 12;
export const FINISHED_PREVIEW = 12;
export const PLATFORM_PREVIEW = 8;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function epochToDay(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export function completionDateFromRaw(rawJson: string | null | undefined): string | null {
  if (!rawJson) return null;
  try {
    const record = asRecord(JSON.parse(rawJson));
    if (!record) return null;
    return epochToDay(record.completion_date_utc) ?? epochToDay(record.completion_date);
  } catch {
    return null;
  }
}

export function isCompleteGame(row: Pick<AchievementInput, "earnedAwards" | "totalAwards" | "percent">): boolean {
  if (row.totalAwards <= 0) return false;
  return row.percent >= 100 || row.earnedAwards >= row.totalAwards;
}

function withDerived(row: AchievementInput): AchievementGame {
  return {
    ...row,
    remainingAwards: Math.max(row.totalAwards - row.earnedAwards, 0),
    complete: isCompleteGame(row),
  };
}

export function isPlayedGame(row: Pick<AchievementInput, "earnedAwards" | "totalAwards">): boolean {
  return row.totalAwards > 0 && row.earnedAwards > 0;
}

export function previewFinished<T>(rows: T[], limit = FINISHED_PREVIEW): { recent: T[]; rest: T[] } {
  return { recent: rows.slice(0, limit), rest: rows.slice(limit) };
}

export function foldPlatforms(rows: PlatformBreakdown[], limit = PLATFORM_PREVIEW): PlatformBreakdown[] {
  if (rows.length <= limit) return rows;
  const head = rows.slice(0, limit);
  const tail = rows.slice(limit);
  const earnedAwards = tail.reduce((sum, row) => sum + row.earnedAwards, 0);
  const totalAwards = tail.reduce((sum, row) => sum + row.totalAwards, 0);
  return [
    ...head,
    {
      platform: "Other",
      games: tail.reduce((sum, row) => sum + row.games, 0),
      earnedAwards,
      totalAwards,
      percent: totalAwards > 0 ? Math.round((earnedAwards / totalAwards) * 100) : 0,
      completed: tail.reduce((sum, row) => sum + row.completed, 0),
    },
  ];
}

export function aggregateAchievements(rows: AchievementInput[], closestLimit = CLOSEST_LIMIT): AchievementOverview {
  const games = rows.filter(isPlayedGame).map(withDerived);
  const earnedAwards = games.reduce((sum, row) => sum + row.earnedAwards, 0);
  const totalAwards = games.reduce((sum, row) => sum + row.totalAwards, 0);
  const platforms = new Map<string, PlatformBreakdown>();

  for (const row of games) {
    const platform = row.platform?.trim() || "Unknown";
    const current = platforms.get(platform) ?? {
      platform,
      games: 0,
      earnedAwards: 0,
      totalAwards: 0,
      percent: 0,
      completed: 0,
    };
    current.games += 1;
    current.earnedAwards += row.earnedAwards;
    current.totalAwards += row.totalAwards;
    if (row.complete) current.completed += 1;
    platforms.set(platform, current);
  }

  const platformRows = [...platforms.values()]
    .map((row) => ({
      ...row,
      percent: row.totalAwards > 0 ? Math.round((row.earnedAwards / row.totalAwards) * 100) : 0,
    }))
    .sort((left, right) => right.games - left.games || left.platform.localeCompare(right.platform));

  const closest = games
    .filter((row) => !row.complete)
    .sort(
      (left, right) =>
        right.percent - left.percent || left.remainingAwards - right.remainingAwards || left.title.localeCompare(right.title),
    )
    .slice(0, closestLimit);

  const finished = games
    .filter((row) => row.complete)
    .sort((left, right) => {
      const leftDate = left.completionDate ?? left.lastPlayedAt ?? "";
      const rightDate = right.completionDate ?? right.lastPlayedAt ?? "";
      return rightDate.localeCompare(leftDate) || left.title.localeCompare(right.title);
    });

  return {
    games: games.length,
    earnedAwards,
    totalAwards,
    percent: totalAwards > 0 ? Math.round((earnedAwards / totalAwards) * 100) : 0,
    completed: finished.length,
    platinum: games.filter((row) => row.earnedPlatinum > 0).length,
    bronze: games.reduce((sum, row) => sum + row.earnedBronze, 0),
    silver: games.reduce((sum, row) => sum + row.earnedSilver, 0),
    gold: games.reduce((sum, row) => sum + row.earnedGold, 0),
    platforms: platformRows,
    closest,
    finished,
  };
}
