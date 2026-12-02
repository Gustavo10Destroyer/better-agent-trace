import type { EventActor, EventEnvelope, KanbanSnapshot } from "@agent-trace/contracts";
import { useQueryClient } from "@tanstack/react-query";
import gsap from "gsap";
import { Bot } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { useWorkspaceFeed } from "../workspaces/WorkspaceFeed";
import { projectKanbanEvent } from "./project-event";

type Point = { x: number; y: number };
type Gesture = { event: EventEnvelope; actor: EventActor };
type Drag = { clone: HTMLElement; original: HTMLElement; cardId: string };

const maxPending = 24;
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

const avatarColors = new Map<string, Promise<string>>();

function hash(value: string) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

export function fallbackAgentColor(actor: Pick<EventActor, "id">) {
  return `hsl(${hash(actor.id) % 360} 68% 55%)`;
}

function hslColor(red: number, green: number, blue: number) {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return null;
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  if (saturation < 0.16) return null;
  let hue: number;
  if (max === r) hue = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / delta + 2) / 6;
  else hue = ((r - g) / delta + 4) / 6;
  return `hsl(${Math.round(hue * 360)} ${Math.round(Math.min(0.82, Math.max(0.55, saturation)) * 100)}% ${Math.round(Math.min(0.64, Math.max(0.44, lightness)) * 100)}%)`;
}

function colorFromAvatar(url: string, fallback: string) {
  const cached = avatarColors.get(url);
  if (cached) return cached;
  const color = new Promise<string>((resolve) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.referrerPolicy = "no-referrer";
    image.decoding = "async";
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 24;
        canvas.height = 24;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return resolve(fallback);
        context.drawImage(image, 0, 0, 24, 24);
        const pixels = context.getImageData(0, 0, 24, 24).data;
        let red = 0;
        let green = 0;
        let blue = 0;
        let count = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          if ((pixels[index + 3] ?? 0) < 128) continue;
          red += pixels[index] ?? 0;
          green += pixels[index + 1] ?? 0;
          blue += pixels[index + 2] ?? 0;
          count += 1;
        }
        resolve(count ? (hslColor(red / count, green / count, blue / count) ?? fallback) : fallback);
      } catch {
        resolve(fallback);
      }
    };
    image.onerror = () => resolve(fallback);
    image.src = url;
  });
  avatarColors.set(url, color);
  return color;
}

function target(root: HTMLElement | null, id: unknown) {
  return typeof id === "string" && root ? root.querySelector<HTMLElement>(`[data-flip-id="${CSS.escape(id)}"]`) : null;
}

function payloadString(event: EventEnvelope, key: string) {
  const value = event.payload[key];
  return typeof value === "string" ? value : undefined;
}

function exactPoint(element: HTMLElement): Point {
  const bounds = element.getBoundingClientRect();
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
}

function pointInsideViewport(point: Point) {
  return point.x >= 0 && point.y >= 0 && point.x <= window.innerWidth && point.y <= window.innerHeight;
}

function visibleCenter(element: HTMLElement | null): Point | undefined {
  if (!element) return undefined;
  const point = exactPoint(element);
  if (!pointInsideViewport(point)) return undefined;
  const clips = [element.closest(".kanban-cards"), element.closest(".kanban-lanes")];
  for (const clip of clips) {
    const bounds = clip?.getBoundingClientRect();
    if (bounds && (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom))
      return undefined;
  }
  return point;
}

function frame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function nextFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function centerOf(bounds: DOMRect): Point {
  return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
}

function sameBounds(left: DOMRect, right: DOMRect) {
  return (
    Math.abs(left.left - right.left) < 0.01 &&
    Math.abs(left.top - right.top) < 0.01 &&
    Math.abs(left.width - right.width) < 0.01 &&
    Math.abs(left.height - right.height) < 0.01
  );
}

async function settledBounds(element: HTMLElement) {
  let bounds = element.getBoundingClientRect();
  const deadline = performance.now() + 1000;
  while (performance.now() < deadline) {
    await nextFrame();
    const next = element.getBoundingClientRect();
    if (sameBounds(bounds, next)) return next;
    bounds = next;
  }
  return bounds;
}

function dropPoint(root: HTMLElement, event: EventEnvelope, source: DOMRect, height: number) {
  const listId = payloadString(event, "parentId");
  const lane = target(root, listId);
  if (!lane) return undefined;
  const sourceList = target(root, event.entityId)?.closest<HTMLElement>("[data-list-id]")?.dataset.listId;
  const before = target(root, payloadString(event, "beforeId"));
  const gap = 7;
  const sourceElement = target(root, event.entityId);
  const sourceBounds = sourceElement?.getBoundingClientRect() ?? source;

  if (before && before !== sourceElement) {
    const bounds = before.getBoundingClientRect();
    const top =
      sourceList === listId && sourceBounds.top < bounds.top ? bounds.top - sourceBounds.height - gap : bounds.top;
    return { x: bounds.left + bounds.width / 2, y: top + height / 2 };
  }

  const cards = [...lane.querySelectorAll<HTMLElement>(".kanban-card")].filter(
    (card) => card !== sourceElement && card.dataset.flipId !== event.entityId,
  );
  const last = cards.map((card) => card.getBoundingClientRect()).sort((left, right) => right.bottom - left.bottom)[0];
  const container = lane.querySelector<HTMLElement>(".kanban-cards");
  if (!container) return visibleCenter(lane);
  const bounds = container.getBoundingClientRect();
  const top = last ? last.bottom + gap : bounds.top + 3;
  return { x: bounds.left + bounds.width / 2, y: top + height / 2 };
}

export function AgentCursors({
  boardId,
  root,
  active,
}: {
  boardId: string;
  root: RefObject<HTMLElement | null>;
  active: boolean;
}) {
  const { workspaceId, listeners, refreshKanban } = useWorkspaceFeed();
  const queryClient = useQueryClient();
  const cursor = useRef<HTMLDivElement>(null);
  const pulse = useRef<HTMLDivElement>(null);
  const avatar = useRef<HTMLImageElement>(null);
  const avatarFallback = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const refresh = useRef(refreshKanban);
  useLayoutEffect(() => {
    refresh.current = refreshKanban;
  }, [refreshKanban]);

  useEffect(() => {
    const layer = cursor.current;
    if (!active || !layer) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const queue: Gesture[] = [];
    const pending = new Set<string>();
    let running = false;
    let stopped = false;
    let currentPoint: Point | undefined;
    let currentActor: string | undefined;
    let drag: Drag | undefined;
    let animation: gsap.core.Timeline | undefined;
    let interruptAnimation: (() => void) | undefined;
    let programmaticScroll = 0;
    let projectedAny = false;

    function play(build: (timeline: gsap.core.Timeline) => void) {
      interruptAnimation?.();
      return new Promise<boolean>((resolve) => {
        if (stopped) return resolve(false);
        let settled = false;
        const finish = (value: boolean) => {
          if (settled) return;
          settled = true;
          if (animation === timeline) animation = undefined;
          if (interruptAnimation === cancel) interruptAnimation = undefined;
          resolve(value);
        };
        const cancel = () => {
          timeline.kill();
          finish(false);
        };
        const timeline = gsap.timeline({ onComplete: () => finish(true), onInterrupt: () => finish(false) });
        animation = timeline;
        interruptAnimation = cancel;
        build(timeline);
      });
    }

    function allowed() {
      return (
        !motion.matches && !document.hidden && root.current && !root.current.querySelector('[data-drag-active="true"]')
      );
    }

    function setPhase(phase: string) {
      layer!.dataset.phase = phase;
    }

    function reveal(element: HTMLElement) {
      programmaticScroll += 1;
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
      setTimeout(() => {
        programmaticScroll = Math.max(0, programmaticScroll - 1);
      }, 300);
    }

    function clearDrag() {
      if (drag) {
        drag.clone.remove();
        drag.original.style.removeProperty("visibility");
        target(root.current, drag.cardId)?.style.removeProperty("visibility");
        drag = undefined;
      }
      if (root.current) delete root.current.dataset.agentDragSource;
    }

    function clearIdentity() {
      delete layer!.dataset.agent;
      delete layer!.dataset.visualAction;
      delete layer!.dataset.visualEntity;
      delete layer!.dataset.phase;
      delete layer!.dataset.sourceX;
      delete layer!.dataset.sourceY;
      delete layer!.dataset.targetX;
      delete layer!.dataset.targetY;
      currentActor = undefined;
    }

    function conceal() {
      const point = currentPoint;
      void play((timeline) => {
        timeline.to(layer, { autoAlpha: 0, duration: 0.18, ease: "power1.out" });
      }).then(() => {
        if (!running && !queue.length) {
          clearIdentity();
          currentPoint = point;
        }
      });
    }

    function showActor(actor: EventActor) {
      layer!.dataset.agent = actor.id;
      currentActor = actor.id;
      if (label.current) label.current.textContent = actor.name;
      const fallback = fallbackAgentColor(actor);
      layer!.style.setProperty("--agent-color", fallback);
      if (avatar.current) {
        avatar.current.hidden = !actor.avatar;
        avatar.current.onerror = () => {
          avatar.current!.hidden = true;
          if (avatarFallback.current) avatarFallback.current.hidden = false;
        };
        if (actor.avatar) avatar.current.src = actor.avatar;
        else avatar.current.removeAttribute("src");
      }
      if (avatarFallback.current) avatarFallback.current.hidden = Boolean(actor.avatar);
      if (actor.avatar) {
        void colorFromAvatar(actor.avatar, fallback).then((color) => {
          if (currentActor === actor.id) layer!.style.setProperty("--agent-color", color);
        });
      }
    }

    async function moveTo(point: Point, duration?: number) {
      const visible = Number(gsap.getProperty(layer, "opacity")) > 0;
      if (!visible || !currentPoint) {
        currentPoint = { x: point.x - 28, y: point.y - 20 };
        gsap.set(layer, { x: currentPoint.x, y: currentPoint.y, autoAlpha: 0, scale: 1, transformOrigin: "0 0" });
      }
      const distance = Math.hypot(point.x - currentPoint.x, point.y - currentPoint.y);
      const time = duration ?? Math.min(0.82, Math.max(0.26, distance / 1500));
      const done = await play((timeline) => {
        timeline.to(layer, { x: point.x, y: point.y, autoAlpha: 1, duration: time, ease: "power3.inOut" });
      });
      if (done) currentPoint = point;
      return done;
    }

    async function click() {
      const ring = pulse.current;
      return play((timeline) => {
        timeline
          .to(layer, { scale: 0.9, duration: 0.09, ease: "power2.in" }, 0)
          .fromTo(
            ring,
            { scale: 0.25, opacity: 0.85 },
            { scale: 2.6, opacity: 0, duration: 0.55, ease: "power2.out" },
            0.04,
          )
          .to(layer, { scale: 1, duration: 0.18, ease: "back.out(2.8)" }, 0.1);
      });
    }

    function snapshot() {
      const queries = queryClient.getQueryCache().findAll({
        queryKey: ["kanban", workspaceId, "snapshot"],
        type: "active",
      });
      for (const query of queries) {
        const data = query.state.data as KanbanSnapshot | undefined;
        if (data?.board?.id === boardId) return { query, data };
      }
      return undefined;
    }

    function applyProjection(event: EventEnvelope) {
      const current = snapshot();
      if (!current) return "failed" as const;
      if (event.sequence <= current.data.sequence) return "current" as const;
      const next = projectKanbanEvent(current.data, event);
      if (!next) return "failed" as const;
      queryClient.setQueryData(current.query.queryKey, next);
      return "applied" as const;
    }

    async function apply(event: EventEnvelope) {
      try {
        const result = applyProjection(event);
        if (result === "failed") await refresh.current();
        else if (result === "applied") projectedAny = true;
        await frame();
        pending.delete(event.eventId);
      } catch {
        /* Keep it pending so the drain flush retries once the queue empties. */
      }
    }

    function settleCard(element: HTMLElement | null, mode: "enter" | "click") {
      if (!element) return;
      if (mode === "enter") {
        gsap.fromTo(
          element,
          { autoAlpha: 0.35, scale: 0.975, y: -5 },
          {
            autoAlpha: 1,
            scale: 1,
            y: 0,
            duration: 0.3,
            ease: "back.out(1.6)",
            clearProps: "transform,opacity,visibility",
          },
        );
        return;
      }
      const control = element.querySelector<HTMLElement>(".card-completion");
      if (control)
        gsap.fromTo(
          control,
          { scale: 0.55, rotate: -8 },
          { scale: 1, rotate: 0, duration: 0.42, ease: "back.out(3)", clearProps: "transform" },
        );
      const color = layer!.style.getPropertyValue("--agent-color") || "transparent";
      gsap.fromTo(
        element,
        { boxShadow: `0 0 0 2px ${color}` },
        { boxShadow: "0 0 0 0 transparent", duration: 0.45, ease: "power2.out", clearProps: "boxShadow" },
      );
    }

    async function animateInspect(board: HTMLElement, event: EventEnvelope) {
      const source = target(board, event.entityId);
      const element = source ?? target(board, payloadString(event, "parentId"));
      if (element) {
        reveal(element);
        await settledBounds(element);
      } else {
        await frame();
      }
      const point = visibleCenter(element ?? null);
      if (!point) {
        await apply(event);
        return true;
      }
      setPhase("approach");
      if (!(await moveTo(point))) return false;
      setPhase("click");
      await click();
      await apply(event);
      const current = target(board, event.entityId);
      settleCard(current, event.type === "card.updated" ? "click" : "enter");
      return true;
    }

    async function animateCompletion(board: HTMLElement, event: EventEnvelope) {
      const card = target(board, event.entityId);
      if (!card) return animateInspect(board, event);
      reveal(card);
      const control = card.querySelector<HTMLElement>(".card-completion") ?? card;
      const point = centerOf(await settledBounds(control));
      layer!.dataset.targetX = point.x.toFixed(2);
      layer!.dataset.targetY = point.y.toFixed(2);
      setPhase("approach");
      if (!(await moveTo(point))) return false;
      setPhase("click");
      await click();
      await apply(event);
      settleCard(target(board, event.entityId), "click");
      return true;
    }

    async function animateMove(board: HTMLElement, event: EventEnvelope) {
      const card = target(board, event.entityId);
      if (!card) return animateInspect(board, event);
      reveal(card);
      const source = await settledBounds(card);
      const origin = centerOf(source);
      layer!.dataset.sourceX = origin.x.toFixed(2);
      layer!.dataset.sourceY = origin.y.toFixed(2);
      setPhase("approach");
      if (!(await moveTo(origin))) return false;
      setPhase("click");
      await click();
      setPhase("pickup");

      const clone = card.cloneNode(true) as HTMLElement;
      clone.removeAttribute("data-flip-id");
      clone.removeAttribute("data-board-motion");
      clone.removeAttribute("id");
      for (const element of clone.querySelectorAll<HTMLElement>("[id]")) element.removeAttribute("id");
      clone.dataset.agentClone = "";
      clone.classList.add("agent-cursor-drag");
      clone.setAttribute("aria-hidden", "true");
      clone.inert = true;
      Object.assign(clone.style, {
        left: `${source.left}px`,
        top: `${source.top}px`,
        width: `${source.width}px`,
        height: `${source.height}px`,
        margin: "0",
      });
      document.body.append(clone);
      card.style.visibility = "hidden";
      if (root.current) root.current.dataset.agentDragSource = event.entityId;
      drag = { clone, original: card, cardId: event.entityId };
      await play((timeline) => {
        timeline.to(clone, { scale: 1.025, rotate: 0.6, duration: 0.16, ease: "power2.out" });
      });

      setPhase("drag");
      const lane = target(board, payloadString(event, "parentId"));
      if (lane) reveal(lane);
      await frame();
      const destination = dropPoint(board, event, source, source.height) ?? origin;
      const delta = { x: destination.x - origin.x, y: destination.y - origin.y };
      const distance = Math.hypot(delta.x, delta.y);
      const time = Math.min(1.05, Math.max(0.36, distance / 1200));
      const moved = await play((timeline) => {
        timeline.to(layer, { x: destination.x, y: destination.y, duration: time, ease: "power3.inOut" }, 0);
        timeline.to(clone, { x: delta.x, y: delta.y, rotate: 0, duration: time, ease: "power3.inOut" }, 0);
      });
      if (!moved) return false;
      currentPoint = destination;
      setPhase("release");
      await play((timeline) => {
        timeline.to(clone, { scale: 0.985, duration: 0.1, ease: "power2.in" });
      });
      await click();
      setPhase("drop");
      await apply(event);
      const settled = target(board, event.entityId);
      if (settled) {
        settled.style.removeProperty("visibility");
        settleCard(settled, "enter");
      }
      await play((timeline) => {
        timeline.to(clone, { opacity: 0, duration: 0.12, ease: "power1.out" });
      });
      clearDrag();
      return true;
    }

    async function animate(gesture: Gesture) {
      const board = root.current;
      if (!board) return false;
      const current = snapshot();
      if (!current || current.data.sequence >= gesture.event.sequence) {
        await apply(gesture.event);
        return true;
      }
      showActor(gesture.actor);
      layer!.dataset.visualAction = gesture.event.type;
      layer!.dataset.visualEntity = gesture.event.entityId;
      if (gesture.event.type === "card.moved") return animateMove(board, gesture.event);
      if (gesture.event.type === "card.completion_changed") return animateCompletion(board, gesture.event);
      return animateInspect(board, gesture.event);
    }

    async function drain() {
      if (running || stopped) return;
      running = true;
      try {
        while (!stopped && queue.length) {
          const gesture = queue.shift()!;
          const completed = await animate(gesture);
          if (!completed) break;
        }
        if (!stopped && !queue.length && (projectedAny || pending.size)) {
          projectedAny = false;
          for (const eventId of pending) pending.delete(eventId);
          try {
            await refresh.current();
          } catch {
            /* The feed will retry on the next event. */
          }
        }
      } finally {
        running = false;
        if (!stopped && queue.length) void drain();
        else if (!stopped) conceal();
      }
    }

    function receive(events: EventEnvelope[]) {
      if (!allowed()) return;
      const claimed: string[] = [];
      for (const event of events) {
        if (
          event.actor?.type !== "agent" ||
          event.actor.id !== event.actorId ||
          event.payload.boardId !== boardId ||
          !actions.has(event.type)
        )
          continue;
        claimed.push(event.eventId);
        pending.add(event.eventId);
        queue.push({ event, actor: event.actor });
      }
      if (queue.length > maxPending) queue.splice(0, queue.length - maxPending);
      if (claimed.length) void drain();
      return claimed;
    }

    function cancelAnimation() {
      interruptAnimation?.();
      animation?.kill();
      animation = undefined;
      interruptAnimation = undefined;
    }

    function interrupt() {
      cancelAnimation();
      clearDrag();
      queue.length = 0;
      if (pending.size || projectedAny) {
        pending.clear();
        projectedAny = false;
        void refresh.current();
      }
      gsap.set(layer, { autoAlpha: 0 });
      clearIdentity();
      currentPoint = undefined;
    }

    function onScroll() {
      if (!programmaticScroll) interrupt();
    }

    function onVisibility() {
      if (document.hidden) interrupt();
    }

    function stopEverything() {
      stopped = true;
      cancelAnimation();
    }

    listeners.add(receive);
    motion.addEventListener("change", interrupt);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", interrupt);
    window.addEventListener("pointerdown", interrupt);
    window.addEventListener("keydown", interrupt);
    return () => {
      stopEverything();
      clearDrag();
      queue.length = 0;
      if (pending.size || projectedAny) {
        pending.clear();
        projectedAny = false;
        void refresh.current();
      }
      listeners.delete(receive);
      motion.removeEventListener("change", interrupt);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", interrupt);
      window.removeEventListener("pointerdown", interrupt);
      window.removeEventListener("keydown", interrupt);
      gsap.killTweensOf(layer);
      gsap.set(layer, { autoAlpha: 0 });
      clearIdentity();
    };
  }, [active, boardId, listeners, queryClient, root, workspaceId]);

  return createPortal(
    <div ref={cursor} className="agent-cursor" aria-hidden="true" data-active={active}>
      <div ref={pulse} className="agent-cursor-pulse" />
      <svg className="agent-cursor-arrow" viewBox="0 0 22 22" aria-hidden="true">
        <path d="M0 0L19.4 7.6L11.2 10.6L7.6 19.4Z" />
      </svg>
      <div className="agent-cursor-label">
        <span className="agent-cursor-avatar">
          <img ref={avatar} hidden alt="" referrerPolicy="no-referrer" />
          <span ref={avatarFallback} className="agent-cursor-avatar-fallback">
            <Bot aria-hidden="true" />
          </span>
        </span>
        <span ref={label} />
      </div>
    </div>,
    document.body,
  );
}
