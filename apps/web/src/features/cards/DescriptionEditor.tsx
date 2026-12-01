import { descriptionInputSchema } from "@agent-trace/contracts";
import type { CardCommand, CardDetails, DescriptionInput } from "@agent-trace/contracts";
import {
  descriptionExtensions,
  descriptionMarkdown,
  publishDescription,
  safeDescriptionUrl,
} from "@agent-trace/editor";
import type { Content } from "@tiptap/core";
import { CodeBlock } from "@tiptap/extension-code-block";
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import { useEffect, useState } from "react";

type Token = { content: string; color?: string | undefined };

function CodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const [highlight, setHighlight] = useState(false);
  const [tokens, setTokens] = useState<Token[][]>();
  const [copied, setCopied] = useState(false);
  const code = node.textContent;
  const info = String(node.attrs.language ?? "");
  const language = info.trim().split(/\s+/)[0] || "text";

  useEffect(() => {
    if (!highlight) return;
    let current = true;
    void import("shiki")
      .then(async ({ bundledLanguages, codeToTokens }) => {
        if (!Object.hasOwn(bundledLanguages, language)) return undefined;
        const result = await codeToTokens(code, {
          lang: language as keyof typeof bundledLanguages,
          theme: "github-dark",
        });
        return result.tokens;
      })
      .then((value) => {
        if (current) setTokens(value);
      })
      .catch(() => {
        if (current) setTokens(undefined);
      });
    return () => {
      current = false;
    };
  }, [code, highlight, language]);

  return (
    <NodeViewWrapper className="card-code">
      <div className="row card-code-tools" contentEditable={false}>
        {editor.isEditable && (
          <label className="field">
            Linguagem
            <input
              aria-label="Linguagem do bloco"
              value={info}
              placeholder="text"
              onChange={(event) => updateAttributes({ language: event.currentTarget.value || null })}
            />
          </label>
        )}
        <button
          type="button"
          className="action quiet"
          aria-pressed={highlight}
          onClick={() => {
            setTokens(undefined);
            setHighlight(!highlight);
          }}
        >
          {highlight ? "Editar código" : "Destacar código"}
        </button>
        <button
          type="button"
          className="action quiet"
          onClick={() => {
            void navigator.clipboard
              .writeText(code)
              .then(() => setCopied(true))
              .catch(() => setCopied(false));
          }}
        >
          {copied ? "Copiado" : "Copiar código"}
        </button>
      </div>
      <pre hidden={highlight}>
        <NodeViewContent<"code"> as="code" />
      </pre>
      {highlight && (
        <pre className="card-highlight" contentEditable={false}>
          <code>
            {tokens
              ? tokens.map((line, index) => (
                  <span key={index}>
                    {line.map((token, column) => (
                      <span style={{ color: token.color }} key={column}>
                        {token.content}
                      </span>
                    ))}
                    {index < tokens.length - 1 ? "\n" : ""}
                  </span>
                ))
              : code}
          </code>
        </pre>
      )}
    </NodeViewWrapper>
  );
}

const codeView = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeView);
  },
});
const extensions = descriptionExtensions(codeView);

export type ChangeCard = (operation: CardCommand, revision?: number) => Promise<boolean>;

export function DescriptionEditor({
  details,
  change,
  disabled,
  readOnly,
}: {
  details: CardDetails;
  change: ChangeCard;
  disabled: boolean;
  readOnly: boolean;
}) {
  const saved = details.description?.markdown ?? "";
  const [baseline, setBaseline] = useState({ markdown: saved, revision: details.card.revision });
  const [mode, setMode] = useState<"rich" | "markdown">("rich");
  const [source, setSource] = useState(saved);
  const [notice, setNotice] = useState("");
  const [url, setUrl] = useState("");
  const [alternative, setAlternative] = useState("");
  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    editable: !readOnly,
    content: (details.description?.document ?? "") as Content,
    editorProps: { attributes: { "aria-label": "Descrição rica", role: "textbox", "aria-multiline": "true" } },
  });
  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [editor, readOnly]);

  function input(): DescriptionInput {
    const content = editor?.getJSON() ?? { type: "doc", content: [{ type: "paragraph" }] };
    return mode === "markdown"
      ? { format: "markdown", markdown: source }
      : descriptionInputSchema.parse({ format: "tiptap", version: 1, document: JSON.parse(JSON.stringify(content)) });
  }
  function parse() {
    try {
      setNotice("");
      return publishDescription(input());
    } catch {
      setNotice(
        "Este conteúdo não pode ser convertido sem perder informações. Confira a sintaxe e os endereços usados.",
      );
    }
  }
  function switchTo(next: typeof mode) {
    if (mode === next) return;
    const document = parse();
    if (!document) return;
    if (next === "rich") editor?.commands.setContent(document.document as Content);
    else setSource(descriptionMarkdown(document));
    setMode(next);
  }
  async function save() {
    const document = parse();
    if (!document) return;
    const expected = saved === baseline.markdown ? details.card.revision : baseline.revision;
    if (await change({ type: "description.set", value: { format: "tiptap", ...document } }, expected)) {
      const markdown = descriptionMarkdown(document);
      setBaseline({ markdown, revision: expected + 1 });
      if (mode === "markdown") setSource(markdown);
    }
  }
  function reload() {
    editor?.commands.setContent((details.description?.document ?? "") as Content);
    setSource(saved);
    setBaseline({ markdown: saved, revision: details.card.revision });
    setNotice("");
  }
  function insertUrl(image: boolean) {
    const address = url.trim();
    if (!safeDescriptionUrl(address, image)) {
      setNotice("Use um endereço de link ou imagem compatível.");
      return;
    }
    if (!editor) return;
    if (image) editor.chain().focus().setImage({ src: address, alt: alternative }).run();
    else if (editor.state.selection.empty)
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: address,
          marks: [{ type: "link", attrs: { href: address } }],
        })
        .run();
    else editor.chain().focus().setLink({ href: address }).run();
    setUrl("");
    setAlternative("");
    setNotice("");
  }

  return (
    <section className="stack" aria-labelledby="description-label">
      <h3 id="description-label">Descrição</h3>
      <div className="row" role="group" aria-label="Formato da descrição">
        <button
          className="action secondary"
          type="button"
          aria-pressed={mode === "rich"}
          onClick={() => switchTo("rich")}
        >
          Texto rico
        </button>
        <button
          className="action secondary"
          type="button"
          aria-pressed={mode === "markdown"}
          onClick={() => switchTo("markdown")}
        >
          Markdown
        </button>
      </div>
      {mode === "markdown" ? (
        <label className="field">
          Descrição em Markdown
          <textarea
            value={source}
            rows={10}
            readOnly={readOnly}
            onChange={(event) => setSource(event.currentTarget.value)}
          />
        </label>
      ) : (
        <>
          {editor && !readOnly && (
            <div className="row card-editor-toolbar" role="group" aria-label="Formatação">
              <button type="button" className="action quiet" onClick={() => editor.chain().focus().toggleBold().run()}>
                Negrito
              </button>
              <button
                type="button"
                className="action quiet"
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                Itálico
              </button>
              <button
                type="button"
                className="action quiet"
                onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              >
                Cabeçalho
              </button>
              <button
                type="button"
                className="action quiet"
                onClick={() => editor.chain().focus().toggleBulletList().run()}
              >
                Lista
              </button>
              <button
                type="button"
                className="action quiet"
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
              >
                Lista numerada
              </button>
              <button
                type="button"
                className="action quiet"
                onClick={() => editor.chain().focus().toggleCodeBlock().run()}
              >
                Bloco de código
              </button>
              <button
                type="button"
                className="action quiet"
                onClick={() => editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()}
              >
                Tabela
              </button>
            </div>
          )}
          <EditorContent className="card-rich-editor" editor={editor} />
          {!readOnly && (
            <details className="card-inline-details">
              <summary>Inserir link ou imagem</summary>
              <div className="stack">
                <label className="field">
                  Endereço
                  <input value={url} onChange={(event) => setUrl(event.currentTarget.value)} />
                </label>
                <label className="field">
                  Texto alternativo da imagem
                  <input value={alternative} onChange={(event) => setAlternative(event.currentTarget.value)} />
                </label>
                <div className="row">
                  <button className="action secondary" type="button" onClick={() => insertUrl(false)}>
                    Inserir link
                  </button>
                  <button className="action secondary" type="button" onClick={() => insertUrl(true)}>
                    Inserir imagem
                  </button>
                </div>
              </div>
            </details>
          )}
        </>
      )}
      {notice && (
        <p className="message-error" role="alert">
          {notice}
        </p>
      )}
      <div className="row">
        {!readOnly && (
          <button className="action primary" type="button" disabled={!editor || disabled} onClick={() => void save()}>
            Salvar descrição
          </button>
        )}
        {saved !== baseline.markdown && (
          <button className="action secondary" type="button" onClick={reload}>
            Recarregar descrição
          </button>
        )}
      </div>
    </section>
  );
}
