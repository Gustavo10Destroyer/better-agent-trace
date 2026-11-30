import { descriptionDocumentSchema, maxDescriptionLength } from "@agent-trace/contracts";
import type { DescriptionDocument, DescriptionInput } from "@agent-trace/contracts";
import { getSchema } from "@tiptap/core";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Image } from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { MarkdownManager } from "@tiptap/markdown";
import type { Node } from "@tiptap/pm/model";
import { StarterKit } from "@tiptap/starter-kit";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

export function descriptionExtensions(codeBlock = CodeBlock) {
  return [
    StarterKit.configure({ codeBlock: false, underline: false, link: { openOnClick: false, autolink: false } }),
    codeBlock,
    TableKit,
    Image,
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
  function canonical(node: unknown, depth: number): unknown {
    if (depth > 100) throw new DescriptionError("Description nesting exceeds the editor's supported depth.");
    if (Array.isArray(node)) return node.map((item) => canonical(item, depth + 1));
    if (node === null || typeof node !== "object") return node;
    const value = node as Record<string, unknown>;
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
  return JSON.stringify(canonical(parser.parse(source), 0));
}

function parseMarkdown(source: string): Node {
  const json = markdown.parse(source);
  const node = json.content?.length ? schema.nodeFromJSON(json) : schema.topNodeType.createAndFill();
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
