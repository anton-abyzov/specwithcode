// Springs for Ask Persi's motion (increment 1884). Mass 1, stiffness k, damping c, stepped with
// semi-implicit Euler at 4 ms, as in the design handoff. Every caller checks reduced motion first.

export function reducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** One animated value. `step` moves it toward its target; `settled` says it has arrived. */
export class Spring {
  value: number;
  target: number;
  velocity = 0;
  constructor(
    value: number,
    public k = 170,
    public c = 20,
  ) {
    this.value = value;
    this.target = value;
  }
  to(target: number, k?: number, c?: number): this {
    this.target = target;
    if (k) this.k = k;
    if (c) this.c = c;
    return this;
  }
  snap(target = this.target): this {
    this.value = this.target = target;
    this.velocity = 0;
    return this;
  }
  step(dt: number): void {
    const n = Math.max(1, Math.ceil(dt / 0.004));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = -this.k * (this.value - this.target) - this.c * this.velocity;
      this.velocity += a * h;
      this.value += this.velocity * h;
    }
    if (this.settled) this.snap();
  }
  get settled(): boolean {
    return Math.abs(this.value - this.target) < 1e-3 && Math.abs(this.velocity) < 1e-2;
  }
}

const curves = new Map<string, { easing: string; duration: number }>();
/**
 * The spring from 0 to 1 as a CSS `linear()` easing and the time it takes to settle, for the Web
 * Animations API and CSS transitions. Overshoot is kept.
 */
export function springCurve(k: number, c: number): { easing: string; duration: number } {
  const key = k + "/" + c;
  const known = curves.get(key);
  if (known) return known;
  const spring = new Spring(0, k, c).to(1);
  const samples = [0];
  const dt = 1 / 60;
  let t = 0;
  while (t < 3) {
    spring.step(dt);
    t += dt;
    samples.push(spring.value);
    if (Math.abs(spring.value - 1) < 0.002 && Math.abs(spring.velocity) < 0.02) break;
  }
  samples[samples.length - 1] = 1;
  const curve = {
    easing: "linear(" + samples.map((v) => Math.round(v * 1000) / 1000).join(", ") + ")",
    duration: Math.round(t * 1000),
  };
  curves.set(key, curve);
  return curve;
}

export const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
export const smoothstep = (x: number) => {
  const v = clamp01(x);
  return v * v * (3 - 2 * v);
};
export const easeOut = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

/**
 * Plays a keyframe pair with a spring, or as a 150 ms fade when motion is reduced (the
 * `reduced` frames, opacity only). Does nothing where the Web Animations API is missing.
 */
export function springIn(
  element: Element | null,
  frames: Keyframe[],
  k: number,
  c: number,
  reduced: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }],
): Animation | undefined {
  if (!element || typeof (element as HTMLElement).animate !== "function") return;
  if (reducedMotion())
    return (element as HTMLElement).animate(reduced, { duration: 150, easing: "ease-out" });
  const { easing, duration } = springCurve(k, c);
  return (element as HTMLElement).animate(frames, { duration, easing });
}
