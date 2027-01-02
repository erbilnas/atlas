import { describe, expect, it } from "vitest";
import { parseTagsJson, plainText, titleCaseLabel } from "../src/lib/text";

describe("plainText", () => {
  it("decodes entities once and then strips tags", () => {
    expect(plainText("Tom &amp; Jerry")).toBe("Tom & Jerry");
    expect(plainText("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
    expect(plainText("&lt;em&gt;Hello&lt;/em&gt;")).toBe("Hello");
    expect(plainText("<b>Keep</b> going")).toBe("Keep going");
  });

  it("does not turn a double-encoded ampersand into a tag delimiter", () => {
    expect(plainText("A &amp;lt; B")).toBe("A &lt; B");
  });

  it("leaves out-of-range numeric entities unchanged", () => {
    expect(plainText("Too big &#1114112;")).toBe("Too big &#1114112;");
    expect(plainText("Too big &#x110000;")).toBe("Too big &#x110000;");
    expect(plainText("Smile &#128512;")).toBe("Smile 😀");
  });
});

describe("titleCaseLabel", () => {
  it("turns slugs into readable names", () => {
    expect(titleCaseLabel("science-fiction")).toBe("Science fiction");
    expect(titleCaseLabel("returning series")).toBe("Returning series");
  });
});

describe("parseTagsJson", () => {
  it("returns string tags and ignores malformed JSON", () => {
    expect(parseTagsJson(JSON.stringify(["noir", "slow"]))).toEqual(["noir", "slow"]);
    expect(parseTagsJson("not-json")).toEqual([]);
    expect(parseTagsJson(JSON.stringify({ tag: "noir" }))).toEqual([]);
    expect(parseTagsJson(JSON.stringify(["noir", 3, "", "  "]))).toEqual(["noir"]);
    expect(parseTagsJson(null)).toEqual([]);
  });
});
