import gsap from "gsap";
import { Flip } from "gsap/Flip";
import { useLayoutEffect, useRef } from "react";
import type { KanbanSnapshot } from "@agent-trace/contracts";

gsap.registerPlugin(Flip);

export function useBoardMotion(snapshot: KanbanSnapshot | undefined, active: boolean) {
  const root = useRef<HTMLElement>(null);
  const previous = useRef<ReturnType<typeof Flip.getState> | undefined>(undefined);
  const motion = useRef<ReturnType<typeof Flip.from> | undefined>(undefined);
  const targets = () => root.current?.querySelectorAll<HTMLElement>("[data-board-motion]") ?? [];
  function stop() {
    const elements = targets();
    if (!motion.current) return;
    Flip.killFlipsOf(elements);
    motion.current = undefined;
  }
  function capture() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    stop();
    previous.current = Flip.getState(targets());
  }
  const order = snapshot?.lanes.map(({ list, cards }) => `${list.id}:${cards.map(({ id }) => id).join(",")}`).join(";");
  useLayoutEffect(() => {
    if (!active) return;
    const elements = targets();
    if (previous.current && elements.length && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      motion.current = Flip.from(previous.current, {
        targets: elements,
        duration: 0.2,
        ease: "power2.out",
        prune: true,
        nested: true,
        simple: true,
      });
    }
    previous.current = undefined;
    return stop;
  }, [active, order]);
  return { root, capture, stop };
}
