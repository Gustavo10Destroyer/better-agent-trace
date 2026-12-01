import { FencedCodeBlock } from "@agent-trace/editor";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { EditorView } from "@tiptap/pm/view";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import { Check, ChevronDown, Copy, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { IconButton, Popover } from "../../ui/primitives";

const syntaxKey = new PluginKey<DecorationSet>("descriptionSyntax");
let shiki: Promise<typeof import("shiki")> | undefined;
const highlighter = () => (shiki ??= import("shiki"));

function highlight(view: EditorView) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  function schedule() {
    const current = ++generation;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const doc = view.state.doc;
      const blocks: { position: number; text: string; language: string }[] = [];
      doc.descendants((node, position) => {
        if (node.type.name !== "codeBlock") return;
        const language = String(node.attrs.language ?? "")
          .trim()
          .split(/\s+/)[0]
          ?.toLowerCase();
        if (language && language !== "text" && node.textContent)
          blocks.push({ position, text: node.textContent, language });
        return false;
      });
      const decorate = async () => {
        if (!blocks.length) return [];
        const { bundledLanguages, codeToTokens } = await highlighter();
        const decorations = await Promise.all(
          blocks.map(async ({ position, text, language }) => {
            if (!Object.hasOwn(bundledLanguages, language)) return [];
            const { tokens } = await codeToTokens(text, {
              lang: language as keyof typeof bundledLanguages,
              theme: "github-dark",
            });
            return tokens.flatMap((line) =>
              line.flatMap((token) =>
                token.color && token.content
                  ? [
                      Decoration.inline(
                        position + 1 + token.offset,
                        position + 1 + token.offset + token.content.length,
                        { style: `color: ${token.color}`, class: "syntax-token" },
                      ),
                    ]
                  : [],
              ),
            );
          }),
        );
        return decorations.flat();
      };
      const decorations = await decorate().catch(() => []);
      if (generation === current && !view.isDestroyed && view.state.doc === doc) {
        view.dispatch(
          view.state.tr.setMeta(syntaxKey, DecorationSet.create(doc, decorations)).setMeta("addToHistory", false),
        );
      }
    }, 110);
  }
  schedule();
  return {
    update(current: EditorView, previous: EditorView["state"]) {
      if (current.state.doc !== previous.doc) schedule();
    },
    destroy() {
      generation++;
      clearTimeout(timer);
    },
  };
}

type Language = { id: string; name: string; aliases?: string[] };

function LanguagePicker({ language, choose }: { language: string; choose: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [languages, setLanguages] = useState<Language[]>([]);
  useEffect(() => {
    if (!open) return;
    let mounted = true;
    void highlighter()
      .then(({ bundledLanguagesInfo }) => {
        if (mounted) setLanguages(bundledLanguagesInfo);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [open]);
  const term = filter.trim().toLowerCase();
  const common = ["javascript", "typescript", "python", "bash", "json", "sql", "html", "css", "markdown"];
  const entries = [{ id: "text", name: "Texto simples" }, ...languages].filter(
    ({ id, name, aliases }) =>
      name.toLowerCase().includes(term) || id.includes(term) || aliases?.some((alias) => alias.includes(term)),
  );
  if (!term)
    entries.sort((a, b) => {
      const rank = (entry: Language) =>
        entry.id === language
          ? -2
          : entry.id === "text"
            ? -1
            : common.includes(entry.id)
              ? common.indexOf(entry.id)
              : common.length;
      return rank(a) - rank(b) || a.name.localeCompare(b.name, "pt-BR");
    });
  function select(id: string) {
    choose(id);
    setOpen(false);
  }
  return (
    <Popover
      label="Selecionar linguagem"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setFilter("");
      }}
      trigger={
        <button className="code-language" type="button" aria-label={`Linguagem do bloco: ${language}`}>
          {language}
          <ChevronDown />
        </button>
      }
    >
      <div className="language-picker">
        <label className="board-search">
          <Search />
          <input
            aria-label="Buscar linguagem"
            placeholder="Buscar linguagem…"
            autoFocus
            value={filter}
            onChange={(event) => setFilter(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && entries[0]) {
                event.preventDefault();
                select(entries[0].id);
              }
              if (event.key === "ArrowDown") {
                event.preventDefault();
                event.currentTarget
                  .closest(".language-picker")
                  ?.querySelector<HTMLButtonElement>(".language-option")
                  ?.focus();
              }
            }}
          />
        </label>
        <div
          className="language-options"
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
            event.preventDefault();
            const focused = document.activeElement;
            if (event.key === "ArrowDown") (focused?.nextElementSibling as HTMLElement | null)?.focus();
            else if (focused?.previousElementSibling) (focused.previousElementSibling as HTMLElement).focus();
            else event.currentTarget.parentElement?.querySelector("input")?.focus();
          }}
        >
          {entries.map(({ id, name }) => (
            <button className="language-option" type="button" key={id} onClick={() => select(id)}>
              {name} {id === language && <Check />}
            </button>
          ))}
          {entries.length === 0 && <p className="muted">Nenhuma linguagem encontrada.</p>}
        </div>
      </div>
    </Popover>
  );
}

function CodeView({ node, editor, updateAttributes }: NodeViewProps) {
  const [feedback, setFeedback] = useState<"copied" | "error">();
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(undefined), 1750);
    return () => clearTimeout(timer);
  }, [feedback]);
  const info = String(node.attrs.language ?? "").trim();
  const language = info.split(/\s+/)[0] || "text";
  return (
    <NodeViewWrapper className="card-code" spellCheck={false}>
      <div className="card-code-tools" contentEditable={false}>
        {editor.isEditable ? (
          <LanguagePicker
            language={language}
            choose={(next) => {
              if (next === language) return;
              const suffix = info.slice(language.length);
              updateAttributes({ language: next === "text" && !suffix ? null : next + suffix });
            }}
          />
        ) : (
          <span className="code-language">{language}</span>
        )}
        <IconButton
          className="code-copy"
          label={feedback === "copied" ? "Copiado" : feedback === "error" ? "Falha ao copiar" : "Copiar código"}
          onClick={() =>
            void navigator.clipboard.writeText(node.textContent).then(
              () => setFeedback("copied"),
              () => setFeedback("error"),
            )
          }
        >
          {feedback === "copied" ? <Check /> : <Copy />}
        </IconButton>
      </div>
      <pre spellCheck={false}>
        <NodeViewContent<"code"> as="code" spellCheck={false} />
      </pre>
    </NodeViewWrapper>
  );
}

export const BrowserCodeBlock = FencedCodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeView);
  },
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin<DecorationSet>({
        key: syntaxKey,
        state: {
          init: () => DecorationSet.empty,
          apply: (transaction, previous) =>
            transaction.getMeta(syntaxKey) ?? previous.map(transaction.mapping, transaction.doc),
        },
        props: { decorations: (state) => syntaxKey.getState(state) },
        view: highlight,
      }),
    ];
  },
});
