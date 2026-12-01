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

describe("editable description round-trips", () => {
  it.each([
    '[Link **formatado**][ref] e ![Mapa][img].\n\n[ref]: https://example.org "Detalhes"\n[img]: https://example.org/map.png',
    "````markdown\n```\n````",
    "~~~md caption=`example`\n```\n~~~",
    "Texto com ![Mapa](https://example.org/map.png) inline.",
    "- ![Mapa](https://example.org/map.png)",
    "## Título com ![Mapa](https://example.org/map.png)",
  ])("round-trips %s", (markdown) => {
    const rich = publishDescription({ format: "markdown", markdown });
    expect(publishDescription({ format: "markdown", markdown: descriptionMarkdown(rich) })).toEqual(rich);
    expect(publishDescription({ format: "tiptap", ...rich })).toEqual(rich);
  });

  it("preserves existing standalone image nodes", () => {
    const image = { type: "image", attrs: { src: "https://example.org/map.png", alt: "Mapa" } };
    const rich = publishDescription({ format: "tiptap", version: 1, document: { type: "doc", content: [image] } });
    expect(rich.document).toMatchObject({ content: [image] });
  });
});
