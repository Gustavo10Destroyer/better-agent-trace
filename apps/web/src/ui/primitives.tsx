import * as Dialog from "@radix-ui/react-dialog";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import * as Tooltip from "@radix-ui/react-tooltip";
import { createContext, useContext, useRef, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { X } from "lucide-react";

const Surface = createContext<HTMLElement | undefined>(undefined);
export const SurfaceProvider = Surface.Provider;
export const TooltipProvider = Tooltip.Provider;

export function DialogPanel({
  title,
  children,
  onClose,
  className = "",
  focusTitle = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  focusTitle?: boolean;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="kanban-overlay" />
        <Dialog.Content
          className={`panel kanban-dialog ${className}`}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            if (focusTitle && titleRef.current) {
              event.preventDefault();
              titleRef.current.focus();
            }
          }}
          onCloseAutoFocus={(event) => {
            if (!previous.current?.isConnected) return;
            event.preventDefault();
            previous.current.focus();
          }}
        >
          <div className="section-heading">
            <Dialog.Title ref={titleRef} tabIndex={focusTitle ? -1 : undefined}>
              {title}
            </Dialog.Title>
            <Dialog.Close asChild>
              <IconButton label="Fechar">
                <X />
              </IconButton>
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function IconButton({
  label,
  className = "",
  children,
  onTooltipEscape,
  ...props
}: ComponentProps<"button"> & { label: string; onTooltipEscape?: (event: KeyboardEvent) => void }) {
  const container = useContext(Surface);
  return (
    <Tooltip.Root disableHoverableContent>
      <Tooltip.Trigger asChild>
        <button type="button" className={`icon-button ${className}`} aria-label={label} {...props}>
          {children}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal container={container}>
        <Tooltip.Content className="tooltip" sideOffset={6} onEscapeKeyDown={onTooltipEscape}>
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

export function Menu({ trigger, children }: { trigger: ReactElement; children: ReactNode }) {
  const container = useContext(Surface);
  return (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>{trigger}</Dropdown.Trigger>
      <Dropdown.Portal container={container}>
        <Dropdown.Content className="menu" sideOffset={6} align="end" collisionPadding={10}>
          {children}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

export function MenuItem({
  children,
  icon,
  danger,
  ...props
}: ComponentProps<typeof Dropdown.Item> & {
  icon?: ReactNode;
  danger?: boolean;
}) {
  return (
    <Dropdown.Item className="menu-item" data-danger={danger} {...props}>
      {icon}
      {children}
    </Dropdown.Item>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <Dropdown.Label className="menu-label">{children}</Dropdown.Label>;
}

export function MenuSeparator() {
  return <Dropdown.Separator className="menu-separator" />;
}

export function Popover({
  trigger,
  children,
  align = "start",
  open,
  onOpenChange,
  label,
}: {
  trigger: ReactElement;
  children: ReactNode;
  align?: "start" | "center" | "end";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  label?: string;
}) {
  const container = useContext(Surface);
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={container}>
        <PopoverPrimitive.Content
          aria-label={label}
          className="popover"
          align={align}
          sideOffset={6}
          collisionPadding={12}
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

export function InlineTitle({
  value,
  label,
  onSave,
  className,
  multiline,
  autoFocus,
}: {
  value: string;
  label: string;
  onSave?: ((value: string) => Promise<boolean>) | undefined;
  className?: string;
  multiline?: boolean;
  autoFocus?: boolean | undefined;
}) {
  const [draft, setDraft] = useState<string>();
  const saving = useRef(false);
  const saveDraft = useRef(onSave);
  if (!onSave) return <span className={className}>{value}</span>;
  async function save(next: string) {
    if (saving.current) return;
    const title = next.trim();
    if (!title || title === value) {
      setDraft(undefined);
      return;
    }
    saving.current = true;
    try {
      if (await saveDraft.current?.(title)) setDraft(undefined);
    } finally {
      saving.current = false;
    }
  }
  const props: ComponentProps<"input"> & ComponentProps<"textarea"> & { "data-title-draft"?: true | undefined } = {
    className: `inline-title ${className ?? ""}`,
    "aria-label": label,
    "data-title-draft": draft !== undefined ? true : undefined,
    value: draft ?? value,
    maxLength: 200,
    autoFocus,
    onChange: (event) => {
      if (draft === undefined) saveDraft.current = onSave;
      setDraft(event.currentTarget.value);
    },
    onBlur: (event) => {
      void save(event.currentTarget.value);
    },
    onKeyDown: (event) => {
      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.currentTarget.blur();
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        setDraft(undefined);
      }
    },
  };
  return multiline ? <textarea {...props} rows={1} /> : <input {...props} />;
}
