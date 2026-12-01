import { descriptionInputSchema } from "@agent-trace/contracts";
import type { CardCommand, CardDetails, DescriptionInput } from "@agent-trace/contracts";
import { descriptionExtensions, descriptionMarkdown, publishDescription } from "@agent-trace/editor";
import { useQueryClient } from "@tanstack/react-query";
import type { Content, JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { CircleAlert, CloudCheck, Code2, LoaderCircle, Type } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { BrowserCodeBlock } from "./EditorCode";
import { EditorTools } from "./EditorTools";

export type ChangeCard = (operation: CardCommand, revision?: number) => Promise<boolean>;
export type DescriptionSave = (
  value: DescriptionInput | null,
  baseline: string,
) => Promise<"saved" | "busy" | "conflict" | "error">;

type Mode = "rich" | "markdown";
type Input = { mode: "markdown"; text: string } | { mode: "rich"; json: JSONContent };
type Draft = { input: Input; baseline: string };
type SaveStatus = "idle" | "saving" | "saved" | "conflict" | "error" | "invalid";
const extensions = descriptionExtensions(BrowserCodeBlock);

function convert(input: Input) {
  return publishDescription(
    input.mode === "markdown"
      ? { format: "markdown", markdown: input.text }
      : descriptionInputSchema.parse({ format: "tiptap", version: 1, document: input.json }),
  );
}

function exportDocument(details: CardDetails): Content {
  return (details.description?.document ?? "") as Content;
}

export function DescriptionEditor({
  details,
  save,
  busy,
  readOnly,
  flush,
  keyboard,
}: {
  details: CardDetails;
  save: DescriptionSave;
  busy: boolean;
  readOnly: boolean;
  flush: RefObject<(() => void) | null>;
  keyboard: RefObject<((event: KeyboardEvent) => boolean) | null>;
}) {
  const client = useQueryClient();
  const draftKey = ["description-draft", details.card.workspaceId, details.card.id];
  const initial = useRef(client.getQueryData<Draft>(draftKey));
  const remote = details.description?.markdown ?? "";
  const baseline = useRef(initial.current?.baseline ?? remote);
  const [draft, setDraft] = useState(initial.current);
  const [mode, setMode] = useState<Mode>(initial.current?.input.mode ?? "rich");
  const [source, setSource] = useState(
    initial.current?.input.mode === "markdown" ? initial.current.input.text : remote,
  );
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [formatWarning, setFormatWarning] = useState(false);
  const activeSave = useRef(false);
  const saveRef = useRef(save);
  const frame = useRef<HTMLDivElement>(null);

  function keep(input: Input, base = baseline.current) {
    const next = { input, baseline: base };
    setDraft(client.setQueryData<Draft>(draftKey, next));
    setStatus("idle");
    setFormatWarning(false);
  }

  const editor = useEditor({
    extensions,
    immediatelyRender: false,
    editable: !readOnly,
    content: initial.current?.input.mode === "rich" ? initial.current.input.json : exportDocument(details),
    editorProps: {
      attributes: { "aria-label": "Descrição rica", role: "textbox", "aria-multiline": "true", spellcheck: "true" },
      handleKeyDown: (_view, event) => {
        if (!keyboard.current?.(event)) return false;
        event.preventDefault();
        event.stopPropagation();
        return true;
      },
    },
    onUpdate({ editor }) {
      keep({ mode: "rich", json: editor.getJSON() });
    },
  });

  useLayoutEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    editor?.setEditable(!readOnly, false);
  }, [editor, readOnly]);
  useEffect(() => {
    if (draft || status === "saving" || remote === baseline.current) return;
    editor?.commands.setContent(exportDocument(details), { emitUpdate: false });
    setSource(remote);
    baseline.current = remote;
    setStatus("idle");
  }, [details, draft, editor, remote, status]);

  const canSave = !readOnly && !busy && draft && status === "idle";
  async function persist() {
    if (!canSave || activeSave.current) return;
    let document;
    try {
      document = convert(draft.input);
    } catch {
      setStatus("invalid");
      return;
    }
    const markdown = descriptionMarkdown(document);
    if (remote !== draft.baseline && markdown !== remote) {
      setStatus("conflict");
      return;
    }
    activeSave.current = true;
    if (markdown !== remote) setStatus("saving");
    const result =
      markdown === remote
        ? "saved"
        : await saveRef.current(markdown ? { format: "tiptap", ...document } : null, draft.baseline);
    activeSave.current = false;
    const current = client.getQueryData<Draft>(draftKey);
    if (result === "saved") {
      baseline.current = markdown;
      if (current === draft || !current) {
        client.removeQueries({ queryKey: draftKey, exact: true });
        setDraft(undefined);
        setStatus("saved");
      } else {
        setDraft(client.setQueryData<Draft>(draftKey, { ...current, baseline: markdown }));
        setStatus("idle");
      }
    } else setStatus(result === "busy" ? "idle" : result);
  }

  useLayoutEffect(() => {
    flush.current = () => {
      void persist();
    };
    return () => {
      flush.current = null;
    };
  });
  useEffect(() => {
    if (!canSave) return;
    const timer = setTimeout(() => void persist(), remote === draft.baseline ? 650 : 0);
    return () => clearTimeout(timer);
  }, [busy, canSave, draft, remote, status]);

  function switchMode(next: Mode) {
    if (mode === next || !editor) return;
    try {
      const document = convert(mode === "markdown" ? { mode, text: source } : { mode, json: editor.getJSON() });
      if (next === "rich") {
        editor.commands.setContent(document.document as Content, { emitUpdate: false });
        if (draft) keep({ mode: "rich", json: editor.getJSON() }, draft.baseline);
      } else {
        const text = descriptionMarkdown(document);
        setSource(text);
        if (draft) keep({ mode: "markdown", text }, draft.baseline);
      }
      setFormatWarning(false);
      setMode(next);
    } catch {
      setFormatWarning(true);
    }
  }

  function reload() {
    client.removeQueries({ queryKey: draftKey, exact: true });
    setDraft(undefined);
    baseline.current = remote;
    setSource(remote);
    editor?.commands.setContent(exportDocument(details), { emitUpdate: false });
    setStatus("idle");
    setFormatWarning(false);
  }

  const problem = status === "conflict" || status === "invalid" || status === "error" || formatWarning;
  return (
    <section className="description-section" aria-labelledby="description-label">
      <div className="description-bar">
        <h3 id="description-label">Descrição</h3>
        <span className="editor-state" role="status" data-state={status}>
          {status === "saving" ? (
            <>
              <LoaderCircle className="spin" /> Salvando…
            </>
          ) : problem ? (
            <CircleAlert aria-hidden="true" />
          ) : status === "saved" ? (
            <>
              <CloudCheck /> Salvo
            </>
          ) : draft ? (
            "Alterações pendentes"
          ) : null}
        </span>
        <div className="segmented editor-modes" role="group" aria-label="Formato da descrição">
          <button type="button" aria-pressed={mode === "rich"} onClick={() => switchMode("rich")}>
            <Type /> Texto rico
          </button>
          <button type="button" aria-pressed={mode === "markdown"} onClick={() => switchMode("markdown")}>
            <Code2 /> Markdown
          </button>
        </div>
      </div>
      {mode === "markdown" ? (
        <textarea
          className="markdown-source"
          aria-label="Descrição em Markdown"
          value={source}
          readOnly={readOnly}
          rows={12}
          spellCheck={false}
          onChange={(event) => {
            const text = event.currentTarget.value;
            setSource(text);
            keep({ mode: "markdown", text });
          }}
        />
      ) : (
        <div className="description-rich" ref={frame} data-empty={editor?.isEmpty ?? true} data-readonly={readOnly}>
          <EditorContent editor={editor} className="card-rich-editor" />
          {editor && !readOnly && <EditorTools editor={editor} frame={frame} keyboard={keyboard} />}
        </div>
      )}
      {problem && (
        <div className="editor-feedback" role="status">
          <span>
            {formatWarning || status === "invalid"
              ? "A conversão perderia conteúdo. O rascunho foi preservado."
              : status === "conflict"
                ? "A descrição foi alterada em outra sessão. Seu rascunho está preservado."
                : "Falha ao salvar. Seu rascunho está preservado."}
          </span>
          {status === "conflict" && draft && (
            <>
              <button type="button" className="action secondary" onClick={reload}>
                Usar versão atual
              </button>
              <button type="button" className="action quiet" onClick={() => keep(draft.input, remote)}>
                Salvar meu rascunho
              </button>
            </>
          )}
          {status === "error" && (
            <button type="button" className="action secondary" onClick={() => setStatus("idle")}>
              Tentar salvar
            </button>
          )}
        </div>
      )}
    </section>
  );
}
