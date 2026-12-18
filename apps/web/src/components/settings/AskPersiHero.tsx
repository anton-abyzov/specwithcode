import { CheckIcon, LoaderCircleIcon, MicIcon, SquareIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { hearingOutcome, type HearingPhase } from "./AskPersiHearingCheck";
import { Chevron, MARK_TONES } from "./AskPersiMark";
import { Spring, clamp01, easeOut, reducedMotion, smoothstep, springIn } from "./askPersiMotion";

export type Listening = HearingPhase;
type Point = { x: number; y: number; a?: number };
export type FlightOrigin = { x: number; y: number; width: number; height: number };

const RECOGNIZED: ReadonlySet<Listening> = new Set(["heard", "day", "sunset", "night"]);
/** The pointer's height in the character's own units (the svg is 120 units, drawn 120 px). */
const BODY = 39;
const TILT = 25;
/** Where the light rests on the voice ring, as an angle. */
const REST_ANGLE = -0.25;
/** The voice ring around the pointer: the round of the mark's bubble, in character units. */
const RING = 28;
/** The bubble's tail on the voice ring, as in the mark: it shows while the ring is whole. */
const TAIL = "M-12.7 24.9L-30.8 32.2L-24.5 13.6";

function offsetIn(element: HTMLElement, root: HTMLElement): Point {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = element;
  while (node && node !== root) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return { x, y };
}
function length(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++)
    total += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
  return total;
}
function along(points: readonly Point[], fraction: number): Point {
  const goal = length(points) * clamp01(fraction);
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    const step = Math.hypot(q.x - p.x, q.y - p.y);
    if (walked + step >= goal) {
      const k = step ? (goal - walked) / step : 0;
      return {
        x: p.x + (q.x - p.x) * k,
        y: p.y + (q.y - p.y) * k,
        a: Math.atan2(q.y - p.y, q.x - p.x),
      };
    }
    walked += step;
  }
  const end = points[points.length - 1]!;
  return { x: end.x, y: end.y, a: 0 };
}
/** A signature under the words: a slight wave, then a flick up at the end. */
function signature(x0: number, x1: number, y: number): Point[] {
  const w = x1 - x0;
  const points: Point[] = [];
  const c1 = { x: x0 + w * 0.32, y: y + 5 };
  const c2 = { x: x0 + w * 0.68, y: y - 3 };
  for (let i = 0; i <= 24; i++) {
    const u = i / 24;
    const v = 1 - u;
    points.push({
      x: v * v * v * x0 + 3 * v * v * u * c1.x + 3 * v * u * u * c2.x + u * u * u * x1,
      y: v * v * v * (y + 1) + 3 * v * v * u * c1.y + 3 * v * u * u * c2.y + u * u * u * (y + 1),
    });
  }
  points.push({ x: x1 + 4, y: y - 1 }, { x: x1 + 8, y: y - 6 });
  return points;
}

/** A single ring of light that runs out from a point around the window's edges. */
function edgeWave(root: HTMLElement, from: { x: number; y: number }) {
  const sheet = root.closest<HTMLElement>("[data-slot=dialog-popup]");
  if (!sheet || typeof sheet.animate !== "function") return;
  const rect = sheet.getBoundingClientRect();
  const scale = rect.width / (sheet.offsetWidth || rect.width);
  const x = (from.x - rect.left) / scale;
  const y = (from.y - rect.top) / scale;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.className = "pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-dialog";
  // Only a 2 px band along the edges shows the ring.
  host.style.padding = "2px";
  host.style.mask =
    "linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0) border-box";
  host.style.webkitMask = "linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)";
  host.style.webkitMaskComposite = "xor";
  const ring = document.createElement("div");
  ring.style.cssText = `position:absolute;left:${x - 120}px;top:${y - 120}px;width:240px;height:240px;border-radius:50%;background:radial-gradient(circle,transparent 50%,color-mix(in oklab,#FFC24D 95%,transparent) 60%,color-mix(in oklab,#FFC24D 50%,transparent) 66%,transparent 74%)`;
  host.append(ring);
  sheet.append(host);
  const reach = Math.hypot(
    Math.max(x, rect.width / scale - x),
    Math.max(y, rect.height / scale - y),
  );
  ring
    .animate(
      [
        { transform: "scale(0.15)", opacity: 0 },
        { transform: "scale(0.4)", opacity: 1, offset: 0.06 },
        { transform: `scale(${(reach / 120) * 1.15})`, opacity: 0 },
      ],
      { duration: 1300, easing: "cubic-bezier(.2,.7,.3,1)" },
    )
    .finished.catch(() => undefined)
    .finally(() => host.remove());
}

/**
 * The first page's hero: the pointer of the Persi Jarvis mark as a character. It squashes with the
 * microphone level, wakes when words arrive, and signs under the phrase when it hears you. No
 * frame is drawn while nothing moves. With reduced motion every move snaps.
 */
export function AskPersiHero({
  phase,
  level,
  busy,
  playing,
  onMic,
  phrase,
  compact = false,
  pulse = 0,
  flightFrom,
}: {
  phase: Listening;
  level?: RefObject<number>;
  busy?: boolean;
  playing?: boolean;
  onMic?: () => void;
  /** A phrase to try, shown under the character as a suggestion. Without it the hero has no microphone. */
  phrase?: string;
  /** A shorter hero for the access page. */
  compact?: boolean;
  /** Increase to make the planet pulse once, as when a permission is granted. */
  pulse?: number;
  /** Where the chevron was on screen before it flew here. */
  flightFrom?: FlightOrigin | null;
}) {
  const tx = useTx();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const character = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const line = useRef<SVGPathElement>(null);
  const burst = useRef<SVGGElement>(null);
  const chip = useRef<HTMLSpanElement>(null);
  const flyer = useRef<HTMLDivElement>(null);
  const flyerShadow = useRef<HTMLDivElement>(null);
  const listening = phase === "listening" || phase === "recognizing";
  const heard = RECOGNIZED.has(phase);
  const active = phase === "preparing" || listening || !!playing;
  // What the animation loop reads; set before each frame so a prop change wakes it.
  const props = useRef({ phase, playing: !!playing, pulse, heardAt: -1, pulseAt: -1, wordsAt: -1 });
  const wake = useRef<() => void>(() => {});
  const flight = useRef(flightFrom ?? null);

  useLayoutEffect(() => {
    const now = typeof performance === "undefined" ? 0 : performance.now();
    const p = props.current;
    if (RECOGNIZED.has(phase) && !RECOGNIZED.has(p.phase)) p.heardAt = now;
    if (!RECOGNIZED.has(phase)) p.heardAt = -1;
    if (phase === "recognizing" && p.phase !== "recognizing") p.wordsAt = now;
    if (pulse !== p.pulse) p.pulseAt = now;
    p.phase = phase;
    p.playing = !!playing;
    p.pulse = pulse;
    wake.current();
  }, [phase, playing, pulse]);

  useEffect(() => {
    const hero = root.current;
    const body = character.current;
    if (!hero || !body || typeof requestAnimationFrame !== "function") return;
    const svg = body.querySelector("svg")!;
    const rot = svg.querySelector<SVGGElement>("[data-rot]")!;
    const shape = svg.querySelector<SVGGElement>("[data-body]")!;
    const echoes = [...svg.querySelectorAll<SVGGElement>("[data-echo]")];
    const orbit = svg.querySelector<SVGEllipseElement>("[data-orbit]")!;
    const planet = svg.querySelector<SVGCircleElement>("[data-planet]")!;
    const ring = svg.querySelector<SVGCircleElement>("[data-ring]")!;
    const tail = svg.querySelector<SVGPathElement>("[data-tail]")!;
    const strokes = burst.current ? [...burst.current.querySelectorAll("line")] : [];
    const rest = () => ({
      x: hero.offsetWidth / 2,
      y: compact ? hero.offsetHeight / 2 : hero.offsetHeight * 0.33,
      s: compact ? 1.15 : 1.45,
    });
    const home = rest();
    const ch = {
      x: new Spring(home.x, 120, 15),
      y: new Spring(home.y, 120, 15),
      s: new Spring(home.s, 200, 20),
      rot: new Spring(0, 140, 16),
      orbit: new Spring(100, 120, 16),
      planet: new Spring(1, 220, 26),
      lift: 0,
      level: 0,
      angle: REST_ANGLE,
      ring: -1,
    };
    const springs = [ch.x, ch.y, ch.s, ch.rot, ch.orbit, ch.planet];
    // The flight from the sidebar, in window coordinates.
    const fly = {
      x: new Spring(0, 120, 15),
      y: new Spring(0, 120, 15),
      s: new Spring(1, 120, 15),
      on: false,
      started: 0,
    };
    let signed: Point[] | null = null;
    let celebrated = -1;
    let frame = 0;
    let last = 0;
    const now = () => performance.now();
    const origin = flight.current;
    if (origin && !reducedMotion()) {
      const r = hero.getBoundingClientRect();
      if (r.width > 0) {
        fly.on = true;
        fly.started = now();
        fly.x.snap(origin.x + origin.width / 2);
        fly.y.snap(origin.y + origin.height / 2);
        fly.s.snap(Math.max(0.1, origin.height / BODY));
        // The orbit and the planet draw in while the chevron is on its way.
        ch.orbit.snap(0);
        ch.planet.snap(0);
      }
    }
    function aim(degrees: number) {
      // The shortest way round.
      let d = degrees - ch.rot.target;
      d = ((d + 540) % 360) - 180;
      ch.rot.to(ch.rot.target + d);
    }
    function underline(): Point[] | null {
      const span = words.current;
      if (!span || !hero) return null;
      const at = offsetIn(span, hero);
      return signature(at.x - 6, at.x + span.offsetWidth + 4, at.y + span.offsetHeight + 1);
    }
    function draw(points: Point[] | null, fraction: number, alpha = 1) {
      const path = line.current;
      if (!path) return;
      if (!points || fraction <= 0) {
        path.style.opacity = "0";
        return;
      }
      const total = length(points);
      path.setAttribute(
        "d",
        "M" + points.map((p) => p.x.toFixed(1) + " " + p.y.toFixed(1)).join("L"),
      );
      path.style.strokeDasharray = `${total} ${total}`;
      path.style.strokeDashoffset = String(total * (1 - clamp01(fraction)));
      path.style.opacity = String(alpha);
    }
    function script(t: number, reduced: boolean) {
      const p = props.current;
      const r = rest();
      let level = 0;
      let speed = 0;
      if (p.phase === "listening" || p.phase === "recognizing") {
        level = clamp01(level0());
        ch.orbit.to(40 + level * 55, 160, 14);
        speed = 0.6 * (1 + level * 2);
      } else if (p.phase === "preparing") {
        ch.orbit.to(46, 120, 16);
        speed = 3.2;
      } else if (p.playing) {
        ch.orbit.to(70, 120, 16);
        speed = 1.4;
      } else if (p.heardAt < 0) ch.orbit.to(100, 140, 14);
      ch.level += (level - ch.level) * Math.min(1, ((t - last) / 1000) * 22 || 0);
      const dt = Math.min(0.05, (t - last) / 1000);
      if (reduced) ch.angle = REST_ANGLE;
      else if (speed) ch.angle += dt * speed;
      else {
        // Back to where the mark keeps its planet, the short way round.
        const turn = Math.PI * 2;
        const goal = REST_ANGLE + Math.round((ch.angle - REST_ANGLE) / turn) * turn;
        ch.angle += (goal - ch.angle) * Math.min(1, dt * 7);
        if (Math.abs(goal - ch.angle) < 1e-3) ch.angle = REST_ANGLE;
      }
      // Words arriving: a small nod.
      if (p.wordsAt > 0) {
        if (!reduced) ch.rot.velocity -= 120;
        p.wordsAt = -1;
      }
      if (p.pulseAt > 0) {
        if (!reduced) {
          ch.ring = 0;
          ch.y.velocity -= 160;
        }
        p.pulseAt = -1;
      }
      if (p.heardAt > 0) {
        const e = t - p.heardAt;
        if (!signed) signed = underline();
        const points = signed;
        if (reduced || !points) {
          draw(points, 1);
          home2(r);
          ch.orbit.to(100);
          ch.planet.to(1);
        } else if (e < 200) {
          const a = points[0]!;
          ch.x.to(a.x - 8, 260, 26);
          ch.y.to(a.y + 11, 260, 26);
          ch.s.to(0.47, 260, 26);
          aim(0);
          ch.orbit.to(0, 300, 30);
          ch.planet.to(0);
          draw(points, 0);
        } else if (e < 830) {
          const f = smoothstep((e - 200) / 550);
          const at = along(points, f);
          ch.x.to(at.x - 8, 700, 50);
          ch.y.to(at.y + 11, 700, 50);
          ch.s.to(0.47, 700, 50);
          aim(Math.max(-TILT, Math.min(TILT, ((at.a ?? 0) * 180) / Math.PI)));
          ch.orbit.to(0, 300, 30);
          ch.planet.to(0);
          draw(points, f);
        } else {
          draw(points, 1);
          home2(r);
          ch.planet.to(1);
          ch.orbit.to(100, 140, 14);
        }
        // Seven short strokes off the end of the signature.
        const b = (e - 750) / 600;
        strokes.forEach((stroke, j) => {
          if (reduced || !points || b <= 0 || b >= 1) {
            stroke.style.opacity = "0";
            return;
          }
          const end = points[points.length - 1]!;
          const angle = -Math.PI * 0.92 + j * ((Math.PI * 0.84) / 6);
          const r0 = 5 + easeOut(b) * 8;
          const r1 = r0 + 5 * (1 - b) + 2;
          stroke.setAttribute("x1", String(end.x + Math.cos(angle) * r0));
          stroke.setAttribute("y1", String(end.y + Math.sin(angle) * r0));
          stroke.setAttribute("x2", String(end.x + Math.cos(angle) * r1));
          stroke.setAttribute("y2", String(end.y + Math.sin(angle) * r1));
          stroke.style.opacity = String(1 - b);
        });
        if (celebrated !== p.heardAt && (reduced || e >= 950)) {
          celebrated = p.heardAt;
          springIn(
            chip.current,
            [{ transform: "translateY(6px) scale(0.6)" }, { transform: "none" }],
            300,
            16,
          );
          if (chip.current) chip.current.style.opacity = "1";
          if (!reduced) {
            ch.ring = 0;
            const box = planet.getBoundingClientRect();
            if (root.current)
              edgeWave(root.current, { x: box.left + box.width / 2, y: box.top + box.height / 2 });
          }
        }
      } else {
        signed = null;
        celebrated = -1;
        draw(null, 0);
        strokes.forEach((stroke) => (stroke.style.opacity = "0"));
        if (chip.current) chip.current.style.opacity = "0";
        home2(r);
        ch.planet.to(1);
      }
    }
    function home2(r: { x: number; y: number; s: number }) {
      ch.x.to(r.x, 120, 15);
      ch.y.to(r.y, 120, 15);
      ch.s.to(r.s, 150, 15);
      aim(0);
    }
    function level0() {
      return level?.current ?? 0;
    }
    function render(dt: number, reduced: boolean) {
      if (!body || !hero) return;
      const speed = Math.hypot(ch.x.velocity, ch.y.velocity);
      const stretch = reduced ? 0 : Math.min(0.3, speed / 3200);
      const direction = (Math.atan2(ch.y.velocity, ch.x.velocity) * 180) / Math.PI;
      ch.lift += ((reduced ? 0 : Math.min(26, speed / 60)) - ch.lift) * Math.min(1, dt * 8);
      const y = ch.y.value - ch.lift * 0.35;
      body.style.transform = `translate(${ch.x.value - 60}px,${y - 60}px) rotate(${direction}deg) scale(${(1 + stretch) * ch.s.value},${(1 - stretch * 0.55) * ch.s.value}) rotate(${-direction}deg)`;
      rot.setAttribute("transform", `rotate(${ch.rot.value.toFixed(2)})`);
      const lv = reduced ? Math.min(ch.level, 0.35) : ch.level;
      shape.setAttribute("transform", `scale(${1 + lv * 0.16},${1 - lv * 0.1})`);
      echoes.forEach((echo, i) => {
        echo.setAttribute("transform", `translate(${-(4 + lv * 9) * (i + 1)} 0)`);
        // The echoes trail the voice only; at rest the chevron is clean.
        echo.setAttribute("opacity", (lv * (i ? 0.26 : 0.45)).toFixed(3));
      });
      const d = Math.max(0, Math.min(100, ch.orbit.value));
      const a = ch.angle;
      const px = RING * Math.cos(a);
      const py = RING * Math.sin(a);
      planet.setAttribute("cx", px.toFixed(2));
      planet.setAttribute("cy", py.toFixed(2));
      planet.setAttribute("opacity", clamp01(ch.planet.value).toFixed(3));
      tail.setAttribute("opacity", (clamp01((d - 88) / 12) * clamp01(ch.planet.value)).toFixed(3));
      const fraction = ((((a / (Math.PI * 2)) % 1) + 1) % 1) * 100;
      orbit.setAttribute("stroke-dasharray", `${d.toFixed(2)} ${(100 - d + 0.001).toFixed(2)}`);
      orbit.setAttribute("stroke-dashoffset", (d - fraction).toFixed(2));
      if (ch.ring >= 0) {
        ch.ring += dt;
        const k = ch.ring / 0.7;
        ring.setAttribute("cx", px.toFixed(2));
        ring.setAttribute("cy", py.toFixed(2));
        ring.setAttribute("r", (6 + k * 26).toFixed(2));
        ring.setAttribute("opacity", Math.max(0, (1 - k) * 0.9).toFixed(3));
        if (k >= 1) {
          ch.ring = -1;
          ring.setAttribute("opacity", "0");
        }
      }
      const el = flyer.current;
      if (fly.on && el) {
        const h = hero.getBoundingClientRect();
        const scale = h.width / (hero.offsetWidth || h.width);
        fly.x.to(h.left + ch.x.value * scale);
        fly.y.to(h.top + ch.y.value * scale);
        fly.s.to(ch.s.value * scale);
        const v = Math.hypot(fly.x.velocity, fly.y.velocity);
        const st = Math.min(0.3, v / 3200);
        const dir = (Math.atan2(fly.y.velocity, fly.x.velocity) * 180) / Math.PI;
        const lift = Math.min(26, v / 60);
        el.style.opacity = "1";
        el.style.transform = `translate(${fly.x.value - 60}px,${fly.y.value - 60 - lift * 0.35}px) rotate(${dir}deg) scale(${(1 + st) * fly.s.value},${(1 - st * 0.55) * fly.s.value}) rotate(${-dir}deg)`;
        if (flyerShadow.current) {
          flyerShadow.current.style.transform = `translate(${fly.x.value - 18}px,${fly.y.value - 9 + 8 * fly.s.value + lift}px) scale(${fly.s.value * (1 - lift / 70)})`;
          flyerShadow.current.style.opacity = String(Math.max(0, 0.8 - lift / 40));
        }
        const near = Math.hypot(fly.x.value - fly.x.target, fly.y.value - fly.y.target) < 1.5;
        if ((near && v < 40) || now() - fly.started > 1600) {
          fly.on = false;
          el.style.opacity = "0";
          if (flyerShadow.current) flyerShadow.current.style.opacity = "0";
        }
      }
      rot.style.opacity = fly.on ? "0" : "1";
    }
    function busyNow(t: number) {
      const p = props.current;
      if (fly.on || ch.ring >= 0) return true;
      if (
        p.phase === "listening" ||
        p.phase === "recognizing" ||
        p.phase === "preparing" ||
        p.playing
      )
        return true;
      if (p.heardAt > 0 && t - p.heardAt < 2000) return true;
      if (p.pulseAt > 0) return true;
      return (
        springs.some((s) => !s.settled) || Math.abs(ch.level) > 0.002 || ch.angle !== REST_ANGLE
      );
    }
    function tick(t: number) {
      const reduced = reducedMotion();
      const dt = Math.min(0.05, (t - last) / 1000);
      script(t, reduced);
      for (const s of springs) {
        if (reduced) s.snap();
        else s.step(dt);
      }
      if (reduced) {
        fly.on = false;
      } else if (fly.on) {
        fly.x.step(dt);
        fly.y.step(dt);
        fly.s.step(dt);
      }
      render(dt, reduced);
      last = t;
      frame = busyNow(t) ? requestAnimationFrame(tick) : 0;
    }
    wake.current = () => {
      if (frame) return;
      last = now();
      frame = requestAnimationFrame(tick);
    };
    // Settle the first frame at once, then animate only what moves.
    last = now();
    script(last, true);
    for (const s of springs) s.snap();
    render(0, true);
    wake.current();
    const resize =
      typeof ResizeObserver === "function" ? new ResizeObserver(() => wake.current()) : null;
    resize?.observe(hero);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      wake.current = () => {};
    };
  }, [compact]);

  const label =
    phase === "stopping"
      ? tx("Cancelling…")
      : playing
        ? tx("End playback")
        : active
          ? tx("Cancel voice check")
          : hearingOutcome(phase)
            ? tx("Try again")
            : tx("Try the mic");
  const ink = "var(--ask-ink)";
  return (
    <div
      ref={root}
      data-moment={
        heard ? "heard" : listening ? "listening" : active || phase === "stopping" ? "busy" : "rest"
      }
      className={cn(
        "relative isolate w-full shrink-0 overflow-hidden",
        "[--ask-ink:#2C1170] [--ask-echo:#6D4FB5] [--ask-orbit:#6D4FB5] dark:[--ask-ink:#F4F0FF] dark:[--ask-echo:#A88CF6] dark:[--ask-orbit:#A88CF6]",
        compact ? "h-36" : "h-62",
      )}
      style={{
        background:
          "radial-gradient(90% 80% at 80% 120%, color-mix(in oklab, #FFC24D 30%, transparent), transparent 60%), radial-gradient(70% 70% at 10% -10%, color-mix(in oklab, var(--popover) 85%, transparent), transparent 60%), linear-gradient(180deg, color-mix(in oklab, var(--primary) 5%, var(--popover)) 0%, color-mix(in oklab, var(--primary) 13%, var(--popover)) 100%)",
      }}
    >
      <svg aria-hidden="true" className="absolute inset-0 size-full opacity-60">
        <defs>
          <pattern id={id + "dots"} width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="var(--ask-orbit)" fillOpacity=".22" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${id}dots)`} />
      </svg>
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 size-full overflow-visible"
      >
        <path
          ref={line}
          fill="none"
          stroke="var(--primary)"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ opacity: 0 }}
        />
        <g ref={burst} stroke="var(--primary)" strokeWidth="2" strokeLinecap="round">
          {Array.from({ length: 7 }, (_, i) => (
            <line key={i} style={{ opacity: 0 }} />
          ))}
        </g>
      </svg>
      <span
        ref={chip}
        aria-hidden="true"
        className="absolute top-3 left-1/2 z-10 flex h-6 -translate-x-1/2 items-center gap-1 rounded-full px-3 bg-primary text-compact font-medium text-primary-foreground shadow-md"
        style={{ opacity: 0 }}
      >
        <CheckIcon className="size-3.5" strokeWidth={2.6} />
        {tx("Heard you")}
      </span>
      <div
        ref={character}
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 z-10 size-30 will-change-transform"
        style={{ transform: "translate(-200px,-200px)" }}
      >
        <svg viewBox="-60 -60 120 120" className="size-30 overflow-visible">
          <ellipse
            data-orbit=""
            rx={RING}
            ry={RING}
            fill="none"
            stroke="var(--ask-orbit)"
            strokeWidth="2.2"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100 0"
            opacity=".9"
          />
          <path
            data-tail=""
            d={TAIL}
            fill="none"
            stroke="var(--ask-orbit)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity=".9"
          />
          <g data-rot="">
            <g data-echo="" opacity="0">
              <Chevron size={BODY} fill="var(--ask-echo)" />
            </g>
            <g data-echo="" opacity="0">
              <Chevron size={BODY} fill="var(--ask-echo)" />
            </g>
            <g data-body="">
              <Chevron size={BODY} fill={ink} />
            </g>
          </g>
          <circle
            data-ring=""
            r="6"
            fill="none"
            stroke={MARK_TONES.gold}
            strokeWidth="1.6"
            opacity="0"
          />
          <circle data-planet="" r="4.5" fill="var(--ask-orbit)" />
        </svg>
      </div>
      {phrase && (
        <p
          className={cn(
            "absolute inset-x-0 top-32 z-10 text-center text-base leading-6 motion-safe:transition-colors",
            listening ? "font-semibold text-foreground" : "font-medium text-muted-foreground",
          )}
        >
          {/* A suggestion, labelled as one: what the person said is shown under "You said". */}
          <span className="me-1.5 text-compact font-normal text-muted-foreground">
            {tx("Try saying")}
          </span>
          <span ref={words}>“{phrase}”</span>
        </p>
      )}
      {onMic && (
        <div className="absolute inset-x-0 bottom-5 z-10 flex justify-center">
          <button
            type="button"
            aria-label={label}
            onClick={onMic}
            disabled={busy && !active}
            className="relative flex h-10 min-w-40 items-center justify-center gap-2.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground shadow-md outline-offset-4 hover:bg-primary/90 disabled:opacity-60 motion-safe:transition-[transform,background-color] motion-safe:active:scale-95"
          >
            {phase === "preparing" || phase === "stopping" ? (
              <LoaderCircleIcon className="size-4.5 motion-safe:animate-spin" />
            ) : active ? (
              <SquareIcon className="size-3.5 fill-current" />
            ) : (
              <MicIcon className="size-4.5" />
            )}
            {label}
            {listening && level && <Meter level={level} />}
          </button>
        </div>
      )}
      {flightFrom &&
        typeof document !== "undefined" &&
        createPortal(
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[102]">
            <div
              ref={flyerShadow}
              className="absolute top-0 left-0 h-4.5 w-9 rounded-full"
              style={{
                opacity: 0,
                background: "radial-gradient(closest-side, rgb(20 12 48 / .3), transparent)",
              }}
            />
            <div ref={flyer} className="absolute top-0 left-0 size-30" style={{ opacity: 0 }}>
              <svg viewBox="-60 -60 120 120" className="size-30 overflow-visible">
                <g className="[--ask-ink:#2C1170] dark:[--ask-ink:#F4F0FF]">
                  <Chevron size={BODY} fill="var(--ask-ink)" />
                </g>
              </svg>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function Meter({ level }: { level: RefObject<number> }) {
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof requestAnimationFrame !== "function") return;
    const bars = Array.from(el.children) as HTMLElement[];
    const samples = bars.map(() => 0);
    let frame = 0;
    let last = 0;
    function draw(time: number) {
      if (time - last >= 65) {
        last = time;
        samples.unshift(level.current);
        samples.pop();
        const reduced = reducedMotion();
        bars.forEach((b, i) => {
          const v = reduced ? level.current : samples[Math.abs(i - 4)]!;
          b.style.transform = "scaleY(" + (0.15 + v * (0.95 - Math.abs(i - 4) * 0.1)) + ")";
        });
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);
  return (
    <span aria-hidden ref={root} className="flex h-5 items-center gap-0.5">
      {Array.from({ length: 9 }, (_, i) => (
        <span
          key={i}
          className="h-full w-0.5 scale-y-0 rounded-full bg-current motion-safe:transition-transform motion-safe:duration-100"
        />
      ))}
    </span>
  );
}
