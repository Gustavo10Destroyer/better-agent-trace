import { descriptionDocumentSchema, maxDescriptionLength } from "@agent-trace/contracts";
import type { DescriptionDocument, DescriptionInput } from "@agent-trace/contracts";
import { getSchema } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Image } from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import type { Node } from "@tiptap/pm/model";
import { StarterKit } from "@tiptap/starter-kit";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

export const FencedCodeBlock = CodeBlock.extend({
  renderMarkdown(node) {
    const code = node.content?.map((child) => child.text ?? "").join("") ?? "";
    const info = String(node.attrs?.language ?? "");
    const marker = info.includes("`") ? "~" : "`";
    let size = 3;
    for (const run of code.matchAll(marker === "~" ? /~+/g : /`+/g)) {
      size = Math.max(size, run[0].length + 1);
    }
    const fence = marker.repeat(size);
    return `${fence}${info}\n${code}\n${fence}`;
  },
});

const DescriptionImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: { default: null, parseHTML: () => null },
      height: { default: null, parseHTML: () => null },
    };
  },
  parseHTML() {
    return [
      {
        tag: this.options.inline ? "img[src]:not([data-block-image])" : "img[data-block-image][src]",
        getAttrs: (element) => (safeDescriptionUrl(element.getAttribute("src") ?? "", true) ? null : false),
      },
    ];
  },
});
const InlineImage = DescriptionImage.extend({ name: "inlineImage" }).configure({ inline: true });
const BlockImage = DescriptionImage.configure({ HTMLAttributes: { "data-block-image": "" } });

function normalizeImages(node: JSONContent, requiresParagraph = false): JSONContent {
  const content = node.content?.map((child, index) => normalizeImages(child, node.type === "listItem" && index === 0));
  if (!content) return node;
  if (node.type === "paragraph" || node.type === "heading") {
    const image = content[0];
    if (
      !requiresParagraph &&
      node.type === "paragraph" &&
      content.length === 1 &&
      (image?.type === "image" || image?.type === "inlineImage") &&
      !image.marks?.length
    ) {
      return { ...image, type: "image" };
    }
    return {
      ...node,
      content: content.map((child) => (child.type === "image" ? { ...child, type: "inlineImage" } : child)),
    };
  }
  return { ...node, content };
}

export function descriptionExtensions(codeBlock = FencedCodeBlock) {
  return [
    StarterKit.configure({ codeBlock: false, underline: false, link: { openOnClick: false, autolink: false } }),
    codeBlock,
    TableKit,
    BlockImage,
    InlineImage,
  ];
}

const schema = getSchema(descriptionExtensions());
const markdown = new MarkdownManager({ extensions: descriptionExtensions() });
const parser = unified().use(remarkParse).use(remarkGfm);

export class DescriptionError extends Error {}

export function safeDescriptionUrl(value: string, image: boolean) {
  if (!value || value.includes("\\") || value.startsWith("//")) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 32 || code === 127) return false;
  }
  try {
    const url = new URL(value, "https://agent-trace.invalid/");
    if (url.protocol === "https:" || url.protocol === "http:") return !url.username && !url.password;
    return !image && url.protocol === "mailto:";
  } catch {
    return false;
  }
}

function markdownSignature(source: string) {
  const tree = parser.parse(source);
  const definitions = new Map<string, Record<string, unknown>>();
  function collect(node: unknown, depth: number) {
    if (depth > 100) throw new DescriptionError("Description nesting exceeds the editor's supported depth.");
    if (!node || typeof node !== "object") return;
    const value = node as Record<string, unknown>;
    if (value.type === "definition" && typeof value.identifier === "string" && !definitions.has(value.identifier)) {
      if (typeof value.url !== "string" || !safeDescriptionUrl(value.url, false)) {
        throw new DescriptionError("The description contains an unsupported URL.");
      }
      definitions.set(value.identifier, value);
    }
    if (Array.isArray(value.children)) {
      for (const child of value.children) collect(child, depth + 1);
    }
  }
  collect(tree, 0);

  function canonical(node: unknown, depth: number): unknown {
    if (depth > 100) throw new DescriptionError("Description nesting exceeds the editor's supported depth.");
    if (Array.isArray(node)) return node.map((item) => canonical(item, depth + 1)).filter((item) => item !== undefined);
    if (node === null || typeof node !== "object") return node;
    const value = node as Record<string, unknown>;
    if (value.type === "definition") return undefined;
    if (value.type === "linkReference" || value.type === "imageReference") {
      const def = definitions.get(String(value.identifier));
      if (!def) throw new DescriptionError("The description contains an unresolved reference.");
      return canonical(
        {
          type: value.type === "linkReference" ? "link" : "image",
          url: def.url,
          title: def.title ?? null,
          ...(value.type === "linkReference" ? { children: value.children } : { alt: value.alt }),
        },
        depth + 1,
      );
    }
    if (value.type === "html") throw new DescriptionError("Raw HTML is not supported in descriptions.");
    if (typeof value.url === "string" && !safeDescriptionUrl(value.url, value.type === "image")) {
      throw new DescriptionError("The description contains an unsupported URL.");
    }

    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter((key) => key !== "position" && key !== "spread")
        .map((key) => [key, canonical(value[key], depth + 1)]),
    );
  }
  return JSON.stringify(canonical(tree, 0));
}

function parseMarkdown(source: string): Node {
  const json = markdown.parse(source);
  const node = json.content?.length ? schema.nodeFromJSON(normalizeImages(json)) : schema.topNodeType.createAndFill();
  if (!node) throw new DescriptionError("The editor could not create a document.");
  node.check();
  return node;
}

function exactKeys(json: unknown, node: Node, depth = 0) {
  if (depth > 100 || typeof json !== "object" || json === null || Array.isArray(json)) {
    throw new DescriptionError("The structured description is invalid.");
  }
  const entry = json as Record<string, unknown>;
  if (Object.keys(entry).some((key) => !["type", "text", "marks", "content", "attrs"].includes(key))) {
    throw new DescriptionError("The document contains unsupported node properties.");
  }
  const attrs = entry.attrs;
  if (attrs && Object.keys(attrs).some((key) => !Object.hasOwn(node.attrs, key))) {
    throw new DescriptionError("The document contains unsupported node attributes.");
  }
  if (Array.isArray(entry.marks)) {
    for (const [index, mark] of entry.marks.entries()) {
      const allowed = node.marks[index];
      if (
        !allowed ||
        !mark ||
        typeof mark !== "object" ||
        Object.keys(mark).some((key) => key !== "type" && key !== "attrs") ||
        (mark.attrs && Object.keys(mark.attrs).some((key) => !Object.hasOwn(allowed.attrs, key)))
      ) {
        throw new DescriptionError("The document contains unsupported marks.");
      }
    }
  }
  if (Array.isArray(entry.content)) {
    for (const [index, child] of entry.content.entries()) exactKeys(child, node.child(index), depth + 1);
  }
}

export function descriptionMarkdown(value: DescriptionDocument) {
  return markdown.serialize(value.document);
}

export function descriptionText(value: DescriptionDocument) {
  const node = schema.nodeFromJSON(value.document);
  return node.textBetween(0, node.content.size, " ", (leaf) => {
    if (leaf.type.name === "hardBreak") return " ";
    return typeof leaf.attrs.alt === "string" ? leaf.attrs.alt : "";
  });
}

export function replaceDescriptionBlock(value: DescriptionDocument, index: number, replacement: DescriptionInput) {
  const blocks = value.document.content;
  if (!Array.isArray(blocks) || !Object.hasOwn(blocks, index)) {
    throw new DescriptionError("No description block exists at that position.");
  }
  const next = publishDescription(replacement).document.content;
  if (!Array.isArray(next) || next.length !== 1) {
    throw new DescriptionError("A block replacement must contain exactly one top-level block.");
  }
  return publishDescription({
    format: "tiptap",
    version: value.version,
    document: { ...value.document, content: blocks.with(index, next[0]!) },
  });
}

export function publishDescription(input: DescriptionInput): DescriptionDocument {
  try {
    let node: Node;
    let originalSignature: string | undefined;
    if (input.format === "markdown") {
      if (input.markdown.length > maxDescriptionLength) throw new DescriptionError("The description is too large.");
      originalSignature = markdownSignature(input.markdown);
      node = parseMarkdown(input.markdown);
    } else {
      if (JSON.stringify(input.document).length > maxDescriptionLength * 4) {
        throw new DescriptionError("The structured description is too large.");
      }
      node = schema.nodeFromJSON(input.document);
      if (node.type !== schema.topNodeType) throw new DescriptionError("Expected a complete editor document.");
      node.check();
      exactKeys(input.document, node);
      node = schema.nodeFromJSON(normalizeImages(node.toJSON()));
      node.check();
    }

    const canonical = descriptionDocumentSchema.parse({ version: 1, document: node.toJSON() });
    const output = descriptionMarkdown(canonical);
    if (output.length > maxDescriptionLength) throw new DescriptionError("The description is too large.");
    const exportedSignature = markdownSignature(output);
    if (
      (originalSignature !== undefined && originalSignature !== exportedSignature) ||
      !parseMarkdown(output).eq(node)
    ) {
      throw new DescriptionError("Some content cannot be represented faithfully in Markdown.");
    }
    return canonical;
  } catch (error) {
    if (error instanceof DescriptionError) throw error;
    throw new DescriptionError("The description contains unsupported Markdown or editor content.");
  }
}
