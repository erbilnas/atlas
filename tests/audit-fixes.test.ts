import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import reactRenderer from "@astrojs/react/server.js";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import LibraryBrowser from "../src/components/LibraryBrowser.astro";
import { getDb, schema } from "../src/db";
import { getImagesDir } from "../src/lib/config";
import { paginateLibrary, parseLibraryQuery, type LibraryTab } from "../src/lib/library";
import type { LibraryCard } from "../src/lib/queries";
import { coverSrc, coverSrcSet, LIBRARY_COVER_SIZES } from "../src/lib/search";
import Base from "../src/layouts/Base.astro";
import NotFound from "../src/pages/404.astro";
import Overview from "../src/pages/index.astro";
import ItemPage from "../src/pages/item/[slug].astro";
import Tvshows from "../src/pages/tvshows.astro";
import { GET as getImage } from "../src/pages/api/images/[id]";

const require = createRequire(import.meta.url);

function card(overrides: Partial<LibraryCard> & Pick<LibraryCard, "id" | "slug" | "title">): LibraryCard {
  return {
    mediaType: "book",
    subtitle: null,
    releaseYear: 1965,
    status: "completed",
    rating: null,
    playtimeMinutes: null,
    completedAt: null,
    addedAt: null,
    coverImageId: 4,
    platform: null,
    achievementPercent: null,
    platinum: false,
    earnedAwards: null,
    totalAwards: null,
    favorite: false,
    ...overrides,
  };
}

async function pageContainer() {
  const container = await AstroContainer.create();
  container.addServerRenderer({ renderer: reactRenderer });
  container.insertPageRoute("/404", NotFound);
  return container;
}

describe("audit fixes", () => {
  it("installs the patched nested esbuild used by drizzle-kit", () => {
    const nested = require("../node_modules/@esbuild-kit/core-utils/node_modules/esbuild/package.json") as {
      version: string;
    };
    expect(nested.version).toBe("0.25.12");
  });

  it("serves a branded 404 and sends missing items there", async () => {
    const container = await pageContainer();
    const notFound = await container.renderToResponse(NotFound, {
      partial: false,
      request: new Request("http://localhost/missing"),
    });
    const notFoundHtml = await notFound.text();
    expect(notFound.status).toBe(404);
    expect(notFoundHtml).toContain("Not found");
    expect(notFoundHtml).toContain('href="/"');

    const missing = await container.renderToResponse(ItemPage, {
      params: { slug: "does-not-exist-xyz" },
      partial: false,
      request: new Request("http://localhost/item/does-not-exist-xyz"),
    });
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("Not found");
  });

  it("redirects /tvshows to /tv", async () => {
    const container = await pageContainer();
    const redirect = await container.renderToResponse(Tvshows, {
      partial: false,
      request: new Request("http://localhost/tvshows"),
    });
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get("location")).toMatch(/\/tv$/);
  });

  it("renders a skip link and a main landmark", async () => {
    const container = await pageContainer();
    const html = await container.renderToString(Base, {
      props: { title: "Probe" },
      slots: { default: "<p>Hi</p>" },
    });
    expect(html).toContain('href="#main"');
    expect(html).toContain('id="main"');
  });

  it("renders library covers with srcset, sizes, and lazy loading after the first row", async () => {
    const items = Array.from({ length: 13 }, (_, index) =>
      card({
        id: index + 1,
        slug: `title-${String(index + 1).padStart(2, "0")}`,
        title: `Title ${String(index + 1).padStart(2, "0")}`,
        coverImageId: index === 12 ? null : 4,
      }),
    );
    const tabs: LibraryTab[] = [{ id: "all", label: "All" }];
    const library = paginateLibrary(items, tabs, parseLibraryQuery(new URLSearchParams(), tabs));
    const container = await pageContainer();
    const html = await container.renderToString(LibraryBrowser, {
      props: {
        library,
        tabs,
        pathname: "/books",
        empty: "None",
      },
    });

    expect(coverSrc(4)).toBe("/api/images/4?w=200");
    expect(coverSrcSet(4)).toBe("/api/images/4?w=200 200w, /api/images/4?w=400 400w");
    expect(coverSrcSet(null)).toBeUndefined();
    expect(html).toContain('src="/api/images/4?w=200"');
    expect(html).toMatch(/srcset="\/api\/images\/4\?w=200 200w, \/api\/images\/4\?w=400 400w"/i);
    expect(html).toContain(`sizes="${LIBRARY_COVER_SIZES}"`);
    expect(html).toContain('src="/api/images/placeholder"');
    expect(html.match(/loading="eager"/g)?.length).toBe(12);
    expect(html.match(/loading="lazy"/g)?.length).toBe(1);
    const placeholderImg = html.match(/<img[^>]*src="\/api\/images\/placeholder"[^>]*>/)?.[0] ?? "";
    expect(placeholderImg).not.toMatch(/srcset=/i);
  });

  it("eager-loads the first overview covers and marks only the LCP candidate high priority", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    for (let index = 1; index <= 8; index += 1) {
      db.insert(schema.mediaItems)
        .values({
          slug: `audit-active-${index}`,
          mediaType: "book",
          title: `Active ${index}`,
          normalizedTitle: `active ${index}`,
          status: "reading",
          addedAt: `2026-12-${String(index).padStart(2, "0")}`,
          primarySource: "manual",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      db.insert(schema.mediaItems)
        .values({
          slug: `audit-recent-${index}`,
          mediaType: "book",
          title: `Recent ${index}`,
          normalizedTitle: `recent ${index}`,
          status: "completed",
          completedAt: `2026-11-${String(index).padStart(2, "0")}`,
          primarySource: "manual",
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const container = await pageContainer();
    const html = await container.renderToString(Overview, {
      partial: false,
      request: new Request("http://localhost/"),
    });

    const sectionImgs = (heading: string) => {
      const start = html.indexOf(`<h2>${heading}</h2>`);
      const next = html.indexOf("<h2>", start + 1);
      const section = html.slice(start, next === -1 ? undefined : next);
      return [...section.matchAll(/<img\b[^>]*>/g)].map((match) => match[0]);
    };

    const active = sectionImgs("In progress");
    const recent = sectionImgs("Recently finished");
    expect(active.length).toBeGreaterThanOrEqual(8);
    expect(recent.length).toBeGreaterThanOrEqual(8);
    expect(active.slice(0, 6).every((img) => img.includes('loading="eager"'))).toBe(true);
    expect(active.slice(6).every((img) => img.includes('loading="lazy"'))).toBe(true);
    expect(recent.slice(0, 6).every((img) => img.includes('loading="eager"'))).toBe(true);
    expect(recent.slice(6).every((img) => img.includes('loading="lazy"'))).toBe(true);
    expect(html.match(/fetchpriority="high"/g)?.length).toBe(1);
    expect(active[0]).toContain('fetchpriority="high"');
    expect(recent.every((img) => !img.includes("fetchpriority="))).toBe(true);
  });

  it("serves 200px and 400px cached covers", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    const image = db
      .insert(schema.cachedImages)
      .values({
        sourceUrl: "https://covers.example/audit-cover.jpg",
        source: "manual",
        hash: "audit-cover",
        mimeType: "image/webp",
        status: "ready",
        fetchedAt: now,
      })
      .returning({ id: schema.cachedImages.id })
      .get();

    mkdirSync(getImagesDir(), { recursive: true });
    const webp = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#d9381e" },
    })
      .webp()
      .toBuffer();
    writeFileSync(path.join(getImagesDir(), `${image.id}-200.webp`), webp);
    writeFileSync(path.join(getImagesDir(), `${image.id}-400.webp`), webp);

    for (const width of [200, 400]) {
      const response = await Promise.resolve(
        getImage({
          params: { id: String(image.id) },
          url: new URL(`http://localhost/api/images/${image.id}?w=${width}`),
        } as unknown as Parameters<typeof getImage>[0]),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("image/webp");
    }

    const missing = await Promise.resolve(
      getImage({
        params: { id: "not-an-id" },
        url: new URL("http://localhost/api/images/not-an-id?w=200"),
      } as unknown as Parameters<typeof getImage>[0]),
    );
    expect(missing.status).toBe(404);

    const unknown = await Promise.resolve(
      getImage({
        params: { id: "999999" },
        url: new URL("http://localhost/api/images/999999?w=200"),
      } as unknown as Parameters<typeof getImage>[0]),
    );
    expect(unknown.status).toBe(404);

    const placeholder = await Promise.resolve(
      getImage({
        params: { id: "placeholder" },
        url: new URL("http://localhost/api/images/placeholder"),
      } as unknown as Parameters<typeof getImage>[0]),
    );
    expect(placeholder.status).toBe(200);
    expect(placeholder.headers.get("Content-Type")).toContain("image/svg+xml");

    const pending = getDb()
      .insert(schema.cachedImages)
      .values({
        sourceUrl: "https://covers.example/pending-cover.jpg",
        source: "manual",
        hash: "pending-cover",
        mimeType: "image/webp",
        status: "pending",
        fetchedAt: new Date().toISOString(),
      })
      .returning({ id: schema.cachedImages.id })
      .get();
    const missingFile = await Promise.resolve(
      getImage({
        params: { id: String(pending.id) },
        url: new URL(`http://localhost/api/images/${pending.id}?w=200`),
      } as unknown as Parameters<typeof getImage>[0]),
    );
    expect(missingFile.status).toBe(200);
    expect(missingFile.headers.get("Content-Type")).toContain("image/svg+xml");
  });

  it("renders an item page when stored tags are malformed", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    const item = db
      .insert(schema.mediaItems)
      .values({
        slug: "audit-malformed-tags",
        mediaType: "book",
        title: "Malformed Tags",
        normalizedTitle: "malformed tags",
        status: "completed",
        primarySource: "manual",
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: schema.mediaItems.id })
      .get();
    db.insert(schema.userExtensions)
      .values({
        mediaItemId: item.id,
        tagsJson: "not-json",
        updatedAt: now,
      })
      .run();

    const container = await pageContainer();
    const response = await container.renderToResponse(ItemPage, {
      params: { slug: "audit-malformed-tags" },
      partial: false,
      request: new Request("http://localhost/item/audit-malformed-tags"),
    });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain("Malformed Tags");
    expect(html).toContain('alt="Malformed Tags"');
  });
});
