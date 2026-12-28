import { describe, expect, it } from "vitest";
import { principalCrew } from "../src/lib/details";
import { formatDay } from "../src/lib/labels";
import { peopleFromPayload } from "../src/lib/trakt-hydrate";

describe("item page display helpers", () => {
  it("formats stored ISO timestamps as YYYY-MM-DD", () => {
    expect(formatDay("2026-12-24T21:26:08.000Z")).toBe("2026-12-24");
    expect(formatDay("2026-04-30")).toBe("2026-04-30");
    expect(formatDay("2025-03-10T13:59:12.000Z")).toBe("2025-03-10");
    expect(formatDay(null)).toBeNull();
  });

  it("keeps principal crew roles and drops assistant directors", () => {
    const crew = principalCrew([
      { name: "Denis Villeneuve", role: "Director" },
      { name: "Sheila Waldron", role: "Script Supervisor" },
      { name: "Jack Ravenscroft", role: "First Assistant Director" },
      { name: "Tanya Lapointe", role: "Second Unit Director" },
      { name: "Joe Barlow", role: "Second Assistant Director" },
      { name: "Frank Herbert", role: "Novel" },
    ]);
    expect(crew).toEqual([
      { name: "Denis Villeneuve", role: "Director" },
      { name: "Frank Herbert", role: "Novel" },
    ]);
  });

  it("does not treat assistant director jobs as director when parsing Trakt people", () => {
    const credits = peopleFromPayload({
      cast: [],
      crew: {
        directing: [
          { person: { name: "Denis Villeneuve" }, jobs: ["Director"] },
          { person: { name: "Jack Ravenscroft" }, jobs: ["First Assistant Director"] },
          { person: { name: "Tanya Lapointe" }, jobs: ["Second Unit Director"] },
        ],
        writing: [{ person: { name: "Frank Herbert" }, jobs: ["Novel"] }],
        production: [{ person: { name: "Sheila Waldron" }, jobs: ["Script Supervisor"] }],
      },
    });
    expect(credits.crew).toEqual([
      { name: "Denis Villeneuve", role: "Director" },
      { name: "Frank Herbert", role: "Novel" },
    ]);
  });

  it("orders crew by role priority and applies the limit after sorting", () => {
    const crew = principalCrew(
      [
        { name: "Hans Zimmer", role: "Original Music Composer" },
        { name: "Greig Fraser", role: "Director of Photography" },
        { name: "Frank Herbert", role: "Novel" },
        { name: "Jon Spaihts", role: "Screenplay" },
        { name: "Denis Villeneuve", role: "Director" },
        { name: "Denis Villeneuve", role: "Screenplay" },
        { name: "Pat Writer", role: "Writer" },
      ],
      4,
    );
    expect(crew).toEqual([
      { name: "Denis Villeneuve", role: "Director" },
      { name: "Jon Spaihts", role: "Screenplay" },
      { name: "Pat Writer", role: "Writer" },
      { name: "Frank Herbert", role: "Novel" },
    ]);
  });

  it("orders Trakt people by role even when composer departments arrive first", () => {
    const credits = peopleFromPayload({
      cast: [],
      crew: {
        sound: [{ person: { name: "Hans Zimmer" }, jobs: ["Original Music Composer"] }],
        camera: [{ person: { name: "Greig Fraser" }, jobs: ["Director of Photography"] }],
        writing: [
          { person: { name: "Frank Herbert" }, jobs: ["Novel"] },
          { person: { name: "Jon Spaihts" }, jobs: ["Screenplay"] },
        ],
        directing: [{ person: { name: "Denis Villeneuve" }, jobs: ["Director"] }],
      },
    });
    expect(credits.crew.map((person) => person.name)).toEqual([
      "Denis Villeneuve",
      "Jon Spaihts",
      "Frank Herbert",
      "Greig Fraser",
      "Hans Zimmer",
    ]);
  });
});
