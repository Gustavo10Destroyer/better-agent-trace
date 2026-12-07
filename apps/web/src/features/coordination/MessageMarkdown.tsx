import { descriptionExtensions, publishDescription } from "@agent-trace/editor";
import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { useMemo } from "react";
import { BrowserCodeBlock } from "../cards/EditorCode";

const extensions = descriptionExtensions(BrowserCodeBlock);

function safeNode(node: JSONContent): JSONContent {
  if (node.type === "image") {
    return { type: "paragraph", content: [{ type: "text", text: String(node.attrs?.alt || "Imagem referenciada") }] };
  }
  return node.content ? { ...node, content: node.content.map(safeNode) } : node;
}

function RichMessage({ markdown }: { markdown: string }) {
  const document = useMemo(() => safeNode(publishDescription({ format: "markdown", markdown }).document), [markdown]);
  const editor = useEditor({ extensions, content: document, editable: false, immediatelyRender: false });
  return <EditorContent className="description-content coordination-markdown" editor={editor} />;
}

export function MessageMarkdown({ markdown }: { markdown: string }) {
  return /[*_~`#[>]|^\s*(?:-|\d+\.)\s/m.test(markdown) ? (
    <RichMessage key={markdown} markdown={markdown} />
  ) : (
    <p className="coordination-plain-message">{markdown}</p>
  );
}
