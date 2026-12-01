import type { Editor } from "@tiptap/core";
import {
  Bold,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Plus,
  Quote,
  Rows3,
  Strikethrough,
  Table2,
  Type,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { Transaction } from "@tiptap/pm/state";
import { safeDescriptionUrl } from "@agent-trace/editor";
import { IconButton, Menu, MenuItem } from "../../ui/primitives";

type Range = { from: number; to: number };
type Mode = "link" | "image";
type Control = { mode: Mode; range: Range };
type Chain = ReturnType<Editor["chain"]>;

const blocks = [
  { title: "Texto", Icon: Type, apply: (chain: Chain) => chain.setParagraph() },
  { title: "Título 1", Icon: Heading1, apply: (chain: Chain) => chain.setHeading({ level: 1 }) },
  { title: "Título 2", Icon: Heading2, apply: (chain: Chain) => chain.setHeading({ level: 2 }) },
  { title: "Título 3", Icon: Heading3, apply: (chain: Chain) => chain.setHeading({ level: 3 }) },
  { title: "Lista", Icon: List, apply: (chain: Chain) => chain.toggleBulletList() },
  { title: "Lista numerada", Icon: ListOrdered, apply: (chain: Chain) => chain.toggleOrderedList() },
  { title: "Bloco de código", Icon: Code2, apply: (chain: Chain) => chain.setCodeBlock() },
  { title: "Citação", Icon: Quote, apply: (chain: Chain) => chain.toggleBlockquote() },
  {
    title: "Tabela",
    Icon: Table2,
    apply: (chain: Chain) => chain.insertTable({ rows: 2, cols: 3, withHeaderRow: true }),
  },
  { title: "Divisor", Icon: Minus, apply: (chain: Chain) => chain.setHorizontalRule() },
  { title: "Imagem", Icon: Image, mode: "image" },
  { title: "Link", Icon: Link2, mode: "link" },
] as const;

const formatting = [
  { title: "Negrito", Icon: Bold, mark: "bold", apply: (chain: Chain) => chain.toggleBold() },
  { title: "Itálico", Icon: Italic, mark: "italic", apply: (chain: Chain) => chain.toggleItalic() },
  { title: "Tachado", Icon: Strikethrough, mark: "strike", apply: (chain: Chain) => chain.toggleStrike() },
  { title: "Código inline", Icon: Code2, mark: "code", apply: (chain: Chain) => chain.toggleCode() },
] as const;

type Slash = Range & { text: string; top: number; left: number };

export function EditorTools({
  editor,
  frame,
  keyboard,
}: {
  editor: Editor;
  frame: RefObject<HTMLDivElement | null>;
  keyboard: RefObject<((event: KeyboardEvent) => boolean) | null>;
}) {
  const [control, setControl] = useState<Control>();
  const [slash, setSlash] = useState<Slash>();
  const [bubble, setBubble] = useState<{ top: number; left: number }>();
  const [index, setIndex] = useState(0);
  const [table, setTable] = useState(editor.isActive("table"));
  const [marks, setMarks] = useState(() => formatting.map(({ mark }) => editor.isActive(mark)));
  const [invalid, setInvalid] = useState(false);
  const slashList = useRef<HTMLDivElement>(null);
  const dismissed = useRef<number | undefined>(undefined);
  useEffect(() => {
    function update() {
      setTable(editor.isActive("table"));
      setMarks(formatting.map(({ mark }) => editor.isActive(mark)));
      const { selection } = editor.state;
      const { $from } = selection;
      const bounds = frame.current?.getBoundingClientRect();
      const container = frame.current?.closest(".detail-scroll")?.getBoundingClientRect();
      if (
        bounds &&
        editor.view.hasFocus() &&
        !selection.empty &&
        !editor.isActive("codeBlock") &&
        editor.state.doc.textBetween(selection.from, selection.to).length > 0
      ) {
        const first = editor.view.coordsAtPos(selection.from);
        const last = editor.view.coordsAtPos(selection.to);
        const center = first.top === last.top ? (first.left + last.right) / 2 : first.left + 48;
        const below = container && first.top - container.top < 46;
        setBubble({
          top: (below ? last.bottom + 7 : first.top - 40) - bounds.top,
          left: Math.max(0, Math.min(center - bounds.left - 73, bounds.width - 146)),
        });
      } else setBubble(undefined);

      const text = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
      const match = /^\/([^/\n]{0,32})$/.exec(text);
      if (!editor.view.hasFocus() || !selection.empty || $from.parent.type.name !== "paragraph" || !match) {
        dismissed.current = undefined;
        setSlash(undefined);
        return;
      }
      const from = $from.start();
      if (!bounds || dismissed.current === from) return;
      const coords = editor.view.coordsAtPos(from);
      const above = Boolean(container && container.bottom - coords.bottom < 205 && coords.top - container.top > 210);
      setSlash({
        from,
        to: selection.from,
        text: match[1] ?? "",
        top: (above ? coords.top - 205 : coords.bottom + 7) - bounds.top,
        left: coords.left - bounds.left,
      });
    }
    function onEdit({ transaction }: { transaction: Transaction }) {
      if (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet) update();
    }
    editor.on("transaction", onEdit);
    editor.on("focus", update);
    function blur({ event }: { event: FocusEvent }) {
      setSlash(undefined);
      if (!(event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest(".editor-bubble"))) {
        setBubble(undefined);
      }
    }
    editor.on("blur", blur);
    return () => {
      editor.off("transaction", onEdit);
      editor.off("focus", update);
      editor.off("blur", blur);
    };
  }, [editor, frame]);

  useEffect(() => {
    setIndex(0);
  }, [slash?.text]);
  const term = slash?.text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
  const matches = blocks.filter(
    ({ title }) =>
      !term ||
      title
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase()
        .includes(term),
  );

  function choose(block: (typeof blocks)[number], range: Range = editor.state.selection) {
    const selection = { from: range.from, to: range.to };
    if ("mode" in block) {
      if (slash) {
        editor.chain().focus().deleteRange(selection).run();
        selection.to = selection.from;
      }
      setInvalid(false);
      setControl({ mode: block.mode, range: selection });
    } else {
      const chain = editor.chain().focus().setTextSelection(selection);
      if (slash) chain.deleteRange(selection);
      block.apply(chain).run();
    }
    setSlash(undefined);
  }

  useLayoutEffect(() => {
    keyboard.current = (event) => {
      if (!slash) {
        if (!bubble || event.key !== "Escape") return false;
        editor.commands.setTextSelection(editor.state.selection.to);
        setBubble(undefined);
        return true;
      }
      if (event.key === "Escape") {
        dismissed.current = slash.from;
        setSlash(undefined);
        return true;
      }
      if (matches.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        setIndex((current) => (current + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
        return true;
      }
      const item = matches[index];
      if (item && (event.key === "Enter" || event.key === "Tab")) {
        choose(item, slash);
        return true;
      }
      return false;
    };
    return () => {
      keyboard.current = null;
    };
  });
  useEffect(() => {
    const list = slashList.current;
    const focused = list?.querySelector<HTMLElement>("[data-active=true]");
    if (!list || !focused) return;
    const top = focused.offsetTop - list.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    if (top + focused.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top + focused.offsetHeight - list.clientHeight;
  }, [index, slash]);

  const tableCommands = [
    { title: "Inserir linha abaixo", run: () => editor.chain().focus().addRowAfter().run() },
    { title: "Inserir coluna à direita", run: () => editor.chain().focus().addColumnAfter().run() },
    { title: "Excluir linha", run: () => editor.chain().focus().deleteRow().run() },
    { title: "Excluir coluna", run: () => editor.chain().focus().deleteColumn().run() },
    { title: "Excluir tabela", run: () => editor.chain().focus().deleteTable().run() },
  ];
  return (
    <>
      {bubble && !control && !slash && (
        <div
          className="editor-bubble"
          style={{ top: bubble.top, left: bubble.left }}
          role="toolbar"
          aria-label="Formatação do texto"
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next && !event.currentTarget.contains(next) && !editor.view.dom.contains(next)) setBubble(undefined);
          }}
        >
          {formatting.map(({ title, Icon, apply }, index) => (
            <IconButton
              key={title}
              label={title}
              aria-pressed={marks[index]}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => apply(editor.chain().focus()).run()}
            >
              <Icon />
            </IconButton>
          ))}
          <IconButton
            label="Inserir link"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setControl({ mode: "link", range: editor.state.selection })}
          >
            <Link2 />
          </IconButton>
        </div>
      )}
      <div className="editor-block-tools">
        <Menu
          trigger={
            <IconButton label="Inserir bloco">
              <Plus />
            </IconButton>
          }
        >
          {blocks.map((block) => (
            <MenuItem key={block.title} icon={<block.Icon />} onSelect={() => choose(block)}>
              {block.title}
            </MenuItem>
          ))}
        </Menu>
        {table && (
          <Menu
            trigger={
              <IconButton label="Ações da tabela">
                <Rows3 />
              </IconButton>
            }
          >
            {tableCommands.map(({ title, run }) => (
              <MenuItem key={title} onSelect={run}>
                {title}
              </MenuItem>
            ))}
          </Menu>
        )}
      </div>
      {slash && (
        <div className="slash-menu menu" style={{ top: slash.top, left: slash.left }}>
          <div className="menu-label">Inserir bloco</div>
          <div ref={slashList} className="slash-options" role="listbox" aria-label="Comandos de barra">
            {matches.map((block, position) => (
              <div
                key={block.title}
                className="menu-item"
                role="option"
                aria-selected={index === position}
                data-active={index === position}
                onPointerMove={() => setIndex(position)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(block, slash)}
              >
                <block.Icon />
                {block.title}
              </div>
            ))}
            {!matches.length && <p className="menu-label">Nenhum bloco encontrado.</p>}
          </div>
        </div>
      )}
      {control && (
        <form
          className="editor-url popover stack"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const url = String(fields.get("url")).trim();
            if (!safeDescriptionUrl(url, control.mode === "image")) {
              setInvalid(true);
              return;
            }
            const chain = editor.chain().focus().setTextSelection(control.range);
            if (control.mode === "image") {
              chain.setImage({ src: url, alt: String(fields.get("alt")).trim() }).run();
            } else if (control.range.from === control.range.to && !editor.isActive("link")) {
              chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
            } else chain.extendMarkRange("link").setLink({ href: url }).run();
            setControl(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setControl(undefined);
              editor.commands.focus();
            }
          }}
        >
          <label className="field">
            Endereço
            <input
              name="url"
              autoFocus
              required
              defaultValue={control.mode === "link" ? (editor.getAttributes("link").href ?? "") : ""}
            />
          </label>
          {control.mode === "image" && (
            <label className="field">
              Texto alternativo
              <input name="alt" />
            </label>
          )}
          {invalid && (
            <p role="alert" className="muted">
              Endereço inválido ou incompatível.
            </p>
          )}
          <div className="row">
            <button className="action primary">{control.mode === "link" ? "Aplicar link" : "Inserir imagem"}</button>
            {control.mode === "link" && editor.isActive("link") && (
              <button
                type="button"
                className="action quiet"
                onClick={() => {
                  editor.chain().focus().setTextSelection(control.range).extendMarkRange("link").unsetLink().run();
                  setControl(undefined);
                }}
              >
                Remover link
              </button>
            )}
            <button
              type="button"
              className="action quiet"
              onClick={() => {
                setControl(undefined);
                editor.commands.focus();
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </>
  );
}
