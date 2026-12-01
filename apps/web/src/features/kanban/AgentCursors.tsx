import type { EventActor, EventEnvelope } from "@agent-trace/contracts";
import gsap from "gsap";
import { MousePointer2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { useWorkspaceFeed } from "../workspaces/WorkspaceFeed";

type Point = { x: number; y: number };
type Intent = { event: EventEnvelope; actor: EventActor; origin: Point | undefined };

const interval = 500;
const maxPending = 12;
const actions = new Set([
  "card.created",
  "card.duplicated",
  "card.moved",
  "card.updated",
  "card.completion_changed",
  "card.archived",
  "card.restored",
  "list.created",
  "list.moved",
  "list.updated",
  "list.archived",
  "list.restored",
]);

function target(root: HTMLElement, id: unknown) {
  return typeof id === "string" ? root.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(id)}"]`) : null;
}

function visiblePoint(element: HTMLElement | null): Point | undefined {
  if (!element) return undefined;
  const bounds = element.getBoundingClientRect();
  const x = bounds.left + Math.min(bounds.width * 0.5, 120);
  const y = bounds.top + Math.min(bounds.height * 0.5, 25);
  if (!bounds.height || x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return undefined;
  const clips = [element.closest(".kanban-cards"), element.closest(".kanban-lanes")];
  for (const clip of clips) {
    const box = clip?.getBoundingClientRect();
    if (box && (x < box.left || x > box.right || y < box.top || y > box.bottom)) return undefined;
  }
  return { x, y };
}

function pointFor(root: HTMLElement, event: EventEnvelope, before = false) {
  const item = target(root, event.entityId);
  if (event.type === "card.completion_changed") {
    return visiblePoint(item?.querySelector<HTMLElement>(".card-completion") ?? item);
  }
  if (!before && event.type === "card.moved") {
    const actualList = item?.closest<HTMLElement>("[data-list-id]")?.dataset.listId;
    if (actualList !== event.payload.parentId) {
      return visiblePoint(target(root, event.payload.beforeId)) ?? visiblePoint(target(root, event.payload.parentId));
    }
  }
  return visiblePoint(item) ?? visiblePoint(target(root, event.payload.parentId));
}

export function AgentCursors({
  boardId,
  root,
  active,
  captureLayout,
}: {
  boardId: string;
  root: RefObject<HTMLElement | null>;
  active: boolean;
  captureLayout: () => void;
}) {
  const { listeners } = useWorkspaceFeed();
  const cursor = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const avatar = useRef<HTMLImageElement>(null);
  const capture = useRef(captureLayout);
  useLayoutEffect(() => {
    capture.current = captureLayout;
  }, [captureLayout]);

  useEffect(() => {
    const layer = cursor.current;
    if (!active || !layer) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let animation: gsap.core.Timeline | undefined;
    let lastStart = -Infinity;
    const queue: Intent[] = [];

    function clear() {
      clearTimeout(timer);
      timer = undefined;
      animation?.kill();
      animation = undefined;
      queue.length = 0;
      gsap.set(layer, { autoAlpha: 0 });
      delete layer!.dataset.agent;
      delete layer!.dataset.visualAction;
    }

    function allowed() {
      return (
        !motion.matches && !document.hidden && root.current && !root.current.querySelector('[data-drag-active="true"]')
      );
    }

    function schedule() {
      if (!queue.length || timer || animation) return;
      const elapsed = performance.now() - lastStart;
      timer = setTimeout(
        () => {
          timer = undefined;
          const board = root.current;
          if (!board || !allowed()) {
            clear();
            return;
          }
          const intent = queue.shift();
          if (!intent) return;
          const { actor, event } = intent;
          const destination = pointFor(board, event) ?? intent.origin;
          if (!destination) {
            schedule();
            return;
          }
          const from = /\.moved$/.test(event.type) ? (intent.origin ?? destination) : destination;
          const node = cursor.current;
          if (!node) return;
          lastStart = performance.now();
          node.dataset.agent = actor.id;
          node.dataset.visualAction = event.type;
          if (label.current) label.current.textContent = actor.name;
          if (avatar.current) {
            avatar.current.hidden = !actor.avatar;
            if (actor.avatar) avatar.current.src = actor.avatar;
            else avatar.current.removeAttribute("src");
          }
          const pulse = node.querySelector(".agent-cursor-pulse");
          gsap.set(node, { x: Math.max(4, from.x - 24), y: Math.max(4, from.y - 22), autoAlpha: 0 });
          animation = gsap.timeline({
            onComplete: () => {
              animation = undefined;
              delete node.dataset.agent;
              delete node.dataset.visualAction;
              schedule();
            },
          });
          animation.to(node, { x: from.x, y: from.y, autoAlpha: 1, duration: 0.22, ease: "power2.out" });
          if (from !== destination) {
            animation.to(node, { x: destination.x, y: destination.y, duration: 0.33, ease: "power2.inOut" });
          }
          if (pulse) {
            animation.fromTo(
              pulse,
              { scale: 0.4, opacity: 0.9 },
              { scale: 1.5, opacity: 0, duration: 0.26, ease: "power2.out" },
            );
          }
          animation.to(node, { autoAlpha: 0, duration: 0.18 }, "+=0.12");
        },
        Math.max(45, interval - elapsed),
      );
    }

    function receive(events: EventEnvelope[]) {
      const board = root.current;
      if (!board || !allowed()) return;
      let moves = false;
      for (const event of events) {
        if (
          event.actor?.type !== "agent" ||
          event.actor.id !== event.actorId ||
          event.payload.boardId !== boardId ||
          !actions.has(event.type)
        )
          continue;
        const origin = pointFor(board, event, true);
        queue.push({ actor: event.actor, event, origin });
        if (origin && event.type.endsWith(".moved")) moves = true;
      }
      if (queue.length > maxPending) queue.splice(0, queue.length - maxPending);
      if (moves) capture.current();
      schedule();
    }

    listeners.add(receive);
    motion.addEventListener("change", clear);
    document.addEventListener("visibilitychange", clear);
    window.addEventListener("scroll", clear, { capture: true, passive: true });
    window.addEventListener("resize", clear);
    window.addEventListener("pointerdown", clear);
    window.addEventListener("keydown", clear);
    return () => {
      listeners.delete(receive);
      motion.removeEventListener("change", clear);
      document.removeEventListener("visibilitychange", clear);
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
      window.removeEventListener("pointerdown", clear);
      window.removeEventListener("keydown", clear);
      clear();
    };
  }, [active, boardId, listeners, root]);

  return createPortal(
    <div ref={cursor} className="agent-cursor" aria-hidden="true">
      <div className="agent-cursor-pulse" />
      <MousePointer2 />
      <div className="agent-cursor-label">
        <img ref={avatar} hidden alt="" referrerPolicy="no-referrer" />
        <span ref={label} />
      </div>
    </div>,
    document.body,
  );
}
