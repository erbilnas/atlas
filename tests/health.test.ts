import { experimental_AstroContainer as AstroContainer } from "astro/container";
import reactRenderer from "@astrojs/react/server.js";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "../src/db";
import { healthSnapshot } from "../src/lib/queries";
import HealthPage from "../src/pages/health.astro";
import { GET as getHealth } from "../src/pages/api/health";

describe("health snapshot", () => {
  it("includes counts, latest sync stamps, and the daily schedule", () => {
    const db = getDb();
    const now = new Date().toISOString();
    db.insert(schema.mediaItems)
      .values({
        slug: "health-show",
        mediaType: "show",
        title: "Health Show",
        normalizedTitle: "health show",
        status: "watching",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .run();
    db.insert(schema.syncRuns)
      .values({
        source: "hltb",
        status: "success",
        startedAt: now,
        finishedAt: now,
      })
      .run();

    const snapshot = healthSnapshot();
    expect(snapshot.ok).toBe(true);
    expect(snapshot.counts.show).toBeGreaterThan(0);
    expect(snapshot.latestSync.hltb).toBe(now);
    expect(snapshot.schedule).toMatchObject({
      intervalHours: expect.any(Number),
      sources: expect.any(Array),
    });
    expect(snapshot.schedule).not.toHaveProperty("lastMessage");
    expect(JSON.stringify(snapshot)).not.toMatch(/SESSION_SECRET|GITHUB_CLIENT_SECRET|STEAM_API_KEY/);
  });

  it("serves the same snapshot from the JSON API and the HTML page", async () => {
    const api = await Promise.resolve(getHealth({} as never));
    const payload = (await api.json()) as ReturnType<typeof healthSnapshot>;
    expect(payload.ok).toBe(true);
    expect(payload.schedule).toBeTruthy();

    const container = await AstroContainer.create();
    container.addServerRenderer({ renderer: reactRenderer });
    const html = await container.renderToString(HealthPage, {
      partial: false,
      request: new Request("http://localhost/health"),
    });
    expect(html).toContain("Health");
    expect(html).toContain("TV shows");
    expect(html).toContain("Board games");
    expect(html).toContain("Daily schedule");
    expect(html).toContain("HowLongToBeat");
    expect(html).not.toContain("SESSION_SECRET");
    expect(payload.schedule).not.toHaveProperty("lastMessage");
  });
});
