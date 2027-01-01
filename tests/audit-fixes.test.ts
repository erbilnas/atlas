import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function read(path: string): string {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

describe("audit fixes", () => {
  it("overrides the nested drizzle-kit esbuild advisory", () => {
    const pkg = JSON.parse(read("../package.json")) as {
      overrides?: { "@esbuild-kit/core-utils"?: { esbuild?: string } };
    };
    expect(pkg.overrides?.["@esbuild-kit/core-utils"]?.esbuild).toBe("0.25.12");
  });

  it("keeps a branded 404 page and sends missing items there", () => {
    const notFound = read("../src/pages/404.astro");
    const itemPage = read("../src/pages/item/[slug].astro");
    const tvshows = read("../src/pages/tvshows.astro");
    expect(notFound).toContain("Astro.response.status = 404");
    expect(notFound).toContain("Not found");
    expect(notFound).toContain('href="/"');
    expect(itemPage).toContain('Astro.rewrite("/404")');
    expect(itemPage).not.toContain('Astro.redirect("/")');
    expect(itemPage).toContain("parseTagsJson");
    expect(tvshows).toContain('Astro.redirect("/tv", 301)');
  });

  it("adds a skip link and lazy library covers", () => {
    const layout = read("../src/layouts/Base.astro");
    const library = read("../src/components/LibraryBrowser.tsx");
    expect(layout).toContain('href="#main"');
    expect(layout).toContain('id="main"');
    expect(library).toContain('loading={index < 12 ? "eager" : "lazy"}');
    expect(library).toContain("?w=200");
  });
});
