import { describe, expect, it } from "vitest";
import { plainText, titleCaseLabel } from "../src/lib/text";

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
});

describe("titleCaseLabel", () => {
  it("turns slugs into readable names", () => {
    expect(titleCaseLabel("science-fiction")).toBe("Science fiction");
    expect(titleCaseLabel("returning series")).toBe("Returning series");
  });
});
