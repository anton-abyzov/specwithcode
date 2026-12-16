import {
  CheckIcon,
  LoaderCircleIcon,
  MicIcon,
  MoonStarIcon,
  SquareIcon,
  SunIcon,
  SunsetIcon,
} from "lucide-react";
import { memo, useEffect, useId, useRef, type RefObject } from "react";
import { useTx } from "../../i18n";
import type { PracticeSignal } from "@specweave-studio/shared/liveAgent/protocol";

export type Light = "day" | "sunset" | "night";
export type Listening = Exclude<PracticeSignal, number> | "preparing" | null;

// The scene is an illustration, not a screenshot. Each layer catches the new light
// independently. No continuous render loop runs when the microphone is off.
const Lake = memo(function Lake({ light }: { light: Light }) {
  const id = useId();
  const night = light === "night";
  const dusk = light === "sunset";
  const [sky, middle, edge, sun, far, rock, shade, trees, water] = night
    ? [
        "#100f38",
        "#373697",
        "#ab9cfd",
        "#f4fbff",
        "#645bba",
        "#302c78",
        "#211f52",
        "#100f32",
        "#36378d",
      ]
    : dusk
      ? [
          "#43265f",
          "#dd668e",
          "#ffce78",
          "#fff5b4",
          "#ce6780",
          "#97466d",
          "#522b5b",
          "#2b2147",
          "#ad4972",
        ]
      : [
          "#354da5",
          "#69bbef",
          "#ffedcb",
          "#fff9cb",
          "#9baedd",
          "#607cb5",
          "#36578e",
          "#172f59",
          "#3284af",
        ];
  const y = night ? 101 : dusk ? 174 : 102;
  const paint = "motion-safe:transition-all motion-safe:duration-1000";
  const url = (part: string) => "url(#" + id + part + ")";
  return (
    <svg
      aria-hidden="true"
      className="absolute inset-0 size-full"
      viewBox="0 0 600 320"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={id + "sky"} x2="0" y2="1">
          <stop className={paint} stopColor={sky} />
          <stop className={paint} offset=".55" stopColor={middle} />
          <stop className={paint} offset="1" stopColor={edge} />
        </linearGradient>
        <linearGradient id={id + "lake"} x2="0" y2="1">
          <stop className={paint} stopColor={edge} />
          <stop className={paint} offset=".38" stopColor={water} />
          <stop className={paint} offset="1" stopColor={shade} />
        </linearGradient>
        <radialGradient id={id + "glow"}>
          <stop className={paint} stopColor={sun} stopOpacity=".8" />
          <stop offset="1" className={paint} stopColor={edge} stopOpacity="0" />
        </radialGradient>
        <path
          id={id + "pine"}
          d="M0 0 -3 9 -1 8 -6 16 -3 15 -8 23 -4 22 -10 30 -6 29 -12 37 -1 35 -1 42 1 42 1 35 12 37 6 29 10 30 4 22 8 23 3 15 6 16 1 8 3 9Z"
        />
      </defs>
      <path d="M0 0H600V209H0Z" fill={url("sky")} />
      <g className={paint} opacity={night ? 1 : 0}>
        {Array.from({ length: 126 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 233) % 601}
            cy={(i * i * 19) % 191}
            r={i % 8 === 0 ? 1.25 : 0.65}
            fill="white"
            opacity={0.32 + (i % 6) / 9}
          />
        ))}
        <path
          d="M131 85L134 75 137 85 146 88 137 90 134 100 131 90 122 88Z M360 104l2-6 2 6 6 2-6 2-2 6-2-6-6-2Z"
          fill="white"
        />
      </g>
      <g className={paint} style={{ transform: "translateY(" + y + "px)" }}>
        <circle cx="424" r={dusk ? 163 : 111} fill={url("glow")} />
        <circle cx="424" r={night ? 20 : 26} className={paint} fill={sun} />
      </g>
      <g className={paint} opacity={night ? 0.07 : 0.48} fill="#fff7e6">
        <path d="M34 96q13-6 35-5t33-7q9-6 22-2 18 10 41 9l59 4Z M357 133l61-3q17-10 38-5t35-1q24 5 65 6Z M125 111l119-3 39 2Z M452 70l93-1-42 4Z" />
      </g>
      <path
        className={paint}
        fill={far}
        d="M0 186 83 128 159 160 221 114 262 145 300 120 344 166 378 145 420 182 476 165 537 103 600 104V210H0Z"
      />
      <path
        className={paint}
        fill={rock}
        d="M0 101 54 138 107 110 129 118 153 87 190 129 200 125 244 171 271 163 300 181 321 175 404 208H0Z M399 205 488 158 509 136 530 148 575 90 600 110V210H397Z"
      />
      <path
        className={paint}
        fill={night ? "#a29cda" : dusk ? "#ffd195" : "#fdfaff"}
        d="m107 110 22 8 24-31 37 42 10-4 26 27-27-14 7 10-37-29-16-19-1 14-8-3-17 20-13-12-19 9Z M220 115l-13 16 14-7 13 1Z M575 90l-36 46 25-18-2 9 14-23 15 12Z"
      />
      <path
        className={paint}
        fill={shade}
        d="M0 127 72 154 127 175 169 164 207 185 250 190 292 206H0Z M443 206 480 190 504 186 528 172 561 163 600 143V209Z"
      />
      <path fill={url("lake")} d="M0 205H600V320H0Z" />
      <g className={paint} fill={shade} opacity=".38">
        <path d="M0 205H281L188 225 109 240 0 274Z M600 205H442l35 12 43 4 80 36Z" />
      </g>
      {Array.from({ length: 48 }, (_, i) => (
        <rect
          key={i}
          x={(i * 91 + 83) % 598}
          y={209 + ((i * 31) % 110)}
          width={4 + (i % 8) * 5}
          height={(i % 2) + 0.5}
          fill="white"
          opacity={0.09 + (i % 4) * 0.055}
          rx="1"
        />
      ))}
      <g className={paint} fill={sun} opacity={dusk ? 0.85 : 0.55}>
        {Array.from({ length: 20 }, (_, i) => (
          <rect
            key={i}
            rx="1"
            x={420 - i * 0.76 + Math.sin(i * 4) * i}
            y={206 + Math.pow(i, 1.35) * 1.8}
            width={9 + i * 1.25}
            height={1 + i * 0.08}
          />
        ))}
      </g>
      <g className={paint} fill={trees}>
        <path d="M0 144Q69 194 131 201L200 218 224 226H0Z M600 159Q561 185 535 189L494 206H600Z" />
        {Array.from({ length: 48 }, (_, i) => (
          <use
            key={i}
            href={"#" + id + "pine"}
            transform={
              "translate(" +
              i * 4.1 +
              " " +
              (139 + i * 1.74) +
              ") scale(" +
              (1.43 - i * 0.025) * (0.5 + ((i * 23) % 11) / 18) +
              ")"
            }
          />
        ))}
        {Array.from({ length: 25 }, (_, i) => (
          <use
            key={i}
            href={"#" + id + "pine"}
            transform={
              "translate(" +
              (600 - i * 4) +
              " " +
              (126 + i * 3.05) +
              ") scale(" +
              (1.52 - i * 0.056) * (0.62 + ((i * 3) % 7) / 14) +
              ")"
            }
          />
        ))}
        <path d="M0 293 48 289 79 298 120 301 201 320H0Z M600 254 544 272 510 291 466 301 337 320H600Z" />
        {Array.from({ length: 19 }, (_, i) => (
          <use
            key={i}
            href={"#" + id + "pine"}
            transform={
              "translate(" +
              (598 - i * 6) +
              " " +
              (166 + i * 7.2 + ((i * 43) % 32)) +
              ") scale(" +
              (2.7 - i * 0.126) +
              ")"
            }
          />
        ))}
        <use href={"#" + id + "pine"} transform="translate(43 225) scale(2.2)" />
        <use href={"#" + id + "pine"} transform="translate(11 198) scale(3.05)" />
        <use href={"#" + id + "pine"} transform="translate(72 257) scale(1.25)" />
      </g>
      <g
        className={paint}
        style={{
          transform: "translateX(" + (night ? 36 : dusk ? 18 : 0) + "px) translateY(-12px)",
        }}
      >
        <path d="M253 258h74l-12 8h-51z" fill="#242345" />
        <path fill="#fff9e6" d="M291 254V187q-6 29-33 67Z" />
        <path className={paint} fill={night ? "#beaafc" : "#ff9762"} d="M295 204v50h25Z" />
        <path d="M292 270v27l-27-27Z" fill="white" opacity=".16" />
        <path d="M248 267h82m-72 4h52" stroke="#fff" strokeOpacity=".5" />
      </g>
      <path
        d="M247 128q7-4 12 4 2-7 9-9m13-12q5-2 8 3 2-5 7-5m-64 31q4-1 6 3 1-4 5-4"
        fill="none"
        strokeWidth="1.7"
        strokeLinecap="round"
        stroke={shade}
      />
    </svg>
  );
});

function Meter({ level }: { level: RefObject<number> }) {
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const bars = Array.from(el.children) as HTMLElement[];
    const samples = bars.map(() => 0);
    let frame = 0,
      last = 0;
    function draw(time: number) {
      if (time - last >= 65) {
        last = time;
        samples.unshift(level.current);
        samples.pop();
        bars.forEach((b, i) => {
          const v = motion.matches ? level.current : samples[Math.abs(i - 7)]!;
          b.style.transform = "scaleY(" + (0.12 + v * (0.98 - Math.abs(i - 7) * 0.065)) + ")";
        });
      }
      frame = requestAnimationFrame(draw);
    }
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [level]);
  return (
    <span aria-hidden ref={root} className="flex h-6 items-center gap-0.5">
      {Array.from({ length: 15 }, (_, i) => (
        <span
          key={i}
          className="h-full w-0.5 scale-y-0 rounded-full bg-current motion-safe:transition-transform motion-safe:duration-100"
        />
      ))}
    </span>
  );
}

export function HandsScene({
  light,
  change,
  phase,
  level,
  busy,
  onMic,
  playing,
}: {
  light: Light;
  change: (light: Light) => void;
  phase: Listening;
  level: RefObject<number>;
  busy: boolean;
  onMic: () => void;
  playing: boolean;
}) {
  const tx = useTx();
  const listening = phase === "listening" || phase === "recognizing";
  const heard = phase === "heard" || phase === "day" || phase === "sunset" || phase === "night";
  const active = phase === "preparing" || listening || playing;
  const label =
    phase === "preparing"
      ? tx("Getting ready…")
      : listening
        ? tx("Listening…")
        : playing
          ? tx("Playing reply")
          : heard
            ? tx("I heard you")
            : tx("Try the mic");
  return (
    <div
      className="relative isolate h-72 w-full shrink-0 overflow-hidden bg-primary sm:h-80"
      data-light={light}
    >
      <Lake light={light} />
      <div className="absolute inset-x-0 top-6 flex justify-center">
        <button
          type="button"
          aria-label={active ? tx("Cancel") : tx("Try the mic")}
          onClick={onMic}
          disabled={busy && !active}
          className="relative flex h-12 min-w-44 items-center justify-center gap-3 rounded-full border border-white/60 bg-black/35 px-4 text-sm font-medium text-white shadow-xl backdrop-blur-xl outline-offset-4 motion-safe:transition-all hover:bg-black/50 motion-safe:active:scale-95"
        >
          {phase === "preparing" ? (
            <LoaderCircleIcon className="size-5 motion-safe:animate-spin" />
          ) : active ? (
            <SquareIcon className="size-4 fill-current" />
          ) : heard ? (
            <CheckIcon className="size-5 motion-safe:animate-in motion-safe:zoom-in" />
          ) : (
            <MicIcon className="size-5" />
          )}
          {label}
          {listening && <Meter level={level} />}
          {heard && !active && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-full border border-white motion-safe:animate-ping motion-safe:[animation-iteration-count:1]"
            />
          )}
        </button>
      </div>
      <div
        role="group"
        aria-label={tx("Sample lighting")}
        className="absolute inset-x-0 bottom-4 mx-auto flex w-fit items-center gap-1 rounded-full border border-white/30 bg-black/35 p-1 text-white shadow-lg backdrop-blur-xl"
      >
        {(
          [
            ["day", tx("Day"), SunIcon],
            ["sunset", tx("Sunset"), SunsetIcon],
            ["night", tx("Night"), MoonStarIcon],
          ] as const
        ).map(([key, name, Icon]) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            aria-pressed={light === key}
            onClick={() => change(key)}
            className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium hover:bg-white/15 aria-pressed:bg-white aria-pressed:text-black motion-safe:transition-colors"
          >
            <Icon className="size-4" />
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}
