import { markdownFixtures } from "@agent-trace/test-support";
import { describe, expect, it } from "vitest";
import { descriptionMarkdown, publishDescription } from "../src/index.js";

describe("published descriptions", () => {
  it.each(markdownFixtures)("keeps $name through the canonical format", ({ markdown }) => {
    const original = publishDescription({ format: "markdown", markdown });
    const exported = descriptionMarkdown(original);
    expect(publishDescription({ format: "markdown", markdown: exported })).toEqual(original);
    expect(publishDescription({ format: "tiptap", ...original })).toEqual(original);
  });

  it("accepts empty descriptions", () => {
    const empty = publishDescription({ format: "markdown", markdown: "" });
    expect(descriptionMarkdown(empty)).toBe("");
  });

  it.each([
    "<!-- private content -->",
    "[Unsafe](javascript:alert%281%29)",
    "![Unsafe](data:image/svg+xml,payload)",
    "- [x] completed task",
  ])("rejects unsafe or lossy Markdown %s", (markdown) => {
    expect(() => publishDescription({ format: "markdown", markdown })).toThrow();
  });

  it("preserves fenced-code info strings", () => {
    const value = publishDescription({ format: "markdown", markdown: "~~~js filename=source.js\nconst x = 1;\n~~~" });
    expect(descriptionMarkdown(value)).toContain("js filename=source.js");
  });

  it("rejects a structured document with ignored attributes", () => {
    expect(() =>
      publishDescription({
        format: "tiptap",
        version: 1,
        document: { type: "doc", content: [{ type: "paragraph", attrs: { unknown: "Keep me" } }] },
      }),
    ).toThrow(/unsupported/);
  });
});
