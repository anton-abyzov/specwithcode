/**
 * A bordered box for the Evals tables. On a narrow sheet the table scrolls
 * sideways inside it, and a fade on each edge that hides columns shows there
 * is more to see.
 */
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { scrollEdges } from "./SkillEvalsPanel.logic";

export function SkillEvalTableScroll({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  const measure = useCallback(() => {
    const element = box.current;
    if (!element) return;
    const next = scrollEdges(element);
    setEdges((current) =>
      current.start === next.start && current.end === next.end ? current : next,
    );
  }, []);
  useEffect(() => {
    measure();
    const element = box.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    return () => observer.disconnect();
  }, [measure]);
  return (
    <div className="relative rounded-md border">
      <div ref={box} className="overflow-x-auto" onScroll={measure}>
        {children}
      </div>
      {edges.start ? (
        <div
          aria-hidden
          data-testid="eval-table-fade-start"
          className="pointer-events-none absolute inset-y-0 start-0 w-6 rounded-s-md bg-linear-to-r from-background to-transparent rtl:bg-linear-to-l"
        />
      ) : null}
      {edges.end ? (
        <div
          aria-hidden
          data-testid="eval-table-fade-end"
          className="pointer-events-none absolute inset-y-0 end-0 w-8 rounded-e-md bg-linear-to-l from-background to-transparent rtl:bg-linear-to-r"
        />
      ) : null}
    </div>
  );
}
