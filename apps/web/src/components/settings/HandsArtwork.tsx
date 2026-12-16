import {
  AudioLinesIcon,
  CalendarDaysIcon,
  CheckIcon,
  MicIcon,
  MousePointer2Icon,
} from "lucide-react";
import shortcutArt from "../../assets/hands-shortcut.webp";
import { useTx } from "../../i18n";
import { PersiMark } from "../PersiMark";

const glyphs: Record<string, string> = {
  Control: "⌃",
  Ctrl: "⌃",
  Option: "⌥",
  Alt: "⌥",
  Command: "⌘",
  Cmd: "⌘",
  CommandOrControl: "⌘",
  CmdOrCtrl: "⌘",
  Shift: "⇧",
  Space: "␣",
  Super: "⌘",
};
export function macShortcut(shortcut: string) {
  return shortcut
    .split("+")
    .map((part) =>
      part === "Alt"
        ? "Option"
        : part === "CmdOrCtrl" || part === "CommandOrControl"
          ? "Command"
          : part,
    )
    .join(" + ");
}

/** Keep the key legends live, including shortcuts rebound before setup. */
function Keycaps({ shortcut }: { shortcut: string }) {
  if (shortcut === "Control+Alt+H")
    return (
      <img
        alt=""
        className="absolute inset-0 size-full object-contain sm:object-cover"
        src={shortcutArt}
      />
    );
  return (
    <div className="flex w-full items-center justify-center gap-[2.5%] px-5">
      {shortcut.split("+").map((part, i) => (
        <div
          key={part + i}
          className="relative flex aspect-square w-1/5 max-w-24 min-w-0 items-center justify-center rounded-dialog border border-white/90 text-3xl font-medium"
          style={{
            background: "linear-gradient(155deg,#fff 0%,#f3f1ff 74%,#dedaf6 100%)",
            color: "#282351",
            boxShadow:
              "0 1px 0 1px #fefeff,0 5px 0 2px #cbc5e6,0 8px 0 2px #aea7d8, 0 15px 24px #23165366, 0 10px 36px #f8d5ff66",
          }}
        >
          <span className={part.length > 2 && !glyphs[part] ? "text-lg" : ""}>
            {glyphs[part] ?? part}
          </span>
          {glyphs[part] && (
            <span className="absolute bottom-[8%] text-2xs font-medium opacity-70 max-sm:hidden">
              {macShortcut(part)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function SampleCalendar({ found }: { found: boolean }) {
  const tx = useTx();
  return (
    <div className="flex w-full flex-col items-center gap-4 px-6 pt-4">
      <div className="flex max-w-full items-center gap-3 rounded-full border border-white/40 bg-white/15 px-4 py-2 text-sm font-medium text-white shadow-lg backdrop-blur-md">
        <PersiMark ground="artwork" className="w-6 shrink-0" />
        <span className="truncate">{tx("Find 30 minutes for us")}</span>
        <AudioLinesIcon className="size-4" />
      </div>
      <div className="relative w-full max-w-sm rounded-dialog border border-white/60 bg-popover p-4 text-xs text-popover-foreground shadow-2xl">
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
          <CalendarDaysIcon className="size-4 text-primary" />
          {tx("Team sync")}
          <span className="ml-auto text-xs font-normal text-muted-foreground">
            {tx("Sample calendar")}
          </span>
        </div>
        <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))] items-center gap-1 text-center">
          <span />
          {[tx("You"), "Mia", "Leo"].map((name) => (
            <span key={name} className="pb-1 font-medium">
              {name}
            </span>
          ))}
          <span className="mr-1 text-muted-foreground">10:00</span>
          <div className="truncate rounded-md bg-primary/15 p-1.5 text-primary">{tx("Focus")}</div>
          <span />
          <div className="truncate rounded-md bg-muted p-1.5">{tx("Design")}</div>
          <span className="mr-1 text-muted-foreground">10:30</span>
          <span />
          <div className="truncate rounded-md bg-muted p-1.5">{tx("Review")}</div>
          <span />
          <span className="mr-1 text-muted-foreground">11:00</span>
          <div
            className={
              found
                ? "col-span-3 flex items-center justify-center gap-2 rounded-md bg-primary p-1.5 font-medium text-primary-foreground"
                : "col-span-3 rounded-md border border-dashed p-1.5 text-muted-foreground"
            }
          >
            {found ? (
              <>
                <CheckIcon className="size-3.5" />
                {tx("11:00 – 11:30 · Everyone is free")}
              </>
            ) : (
              tx("Open")
            )}
          </div>
        </div>
        {found && (
          <MousePointer2Icon className="absolute -bottom-1 right-[13%] size-8 fill-black text-white drop-shadow-lg motion-safe:animate-bounce" />
        )}
      </div>
    </div>
  );
}

export function HandsArtwork({
  kind,
  shortcut,
  found = false,
}: {
  kind: "welcome" | "shortcut" | "voice";
  shortcut: string;
  found?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className="relative isolate flex h-72 w-full shrink-0 items-center justify-center overflow-hidden sm:h-80"
      style={{
        background:
          "radial-gradient(ellipse at 84% 116%, #ffd89c 3%, transparent 43%), radial-gradient(ellipse at 12% 92%, #da9fea 0%, transparent 54%), linear-gradient(168deg,#101438 2%,#393585 45%,#9476de 69%,#f9b4a3 99%)",
      }}
    >
      <svg
        className="absolute inset-0 -z-10 size-full"
        viewBox="0 0 560 320"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        {Array.from({ length: 90 }, (_, i) => (
          <circle
            key={i}
            cx={(i * 179) % 563}
            cy={(i * i * 17) % 239}
            r={i % 4 === 0 ? 1 : 0.65}
            fill="white"
            opacity={0.17 + (i % 5) / 10}
          />
        ))}
        <ellipse
          cx="284"
          cy="325"
          rx="404"
          ry="194"
          transform="rotate(-20 284 325)"
          stroke="white"
          strokeOpacity=".28"
        />
        <path d="M-20 320Q310 140 600 263V340H-20Z" fill="#f9d7ff" opacity=".12" />
        <path d="M-20 241C124 323 318 343 580 207V340H-20Z" fill="white" opacity=".14" />
        <path
          d="M462 78l1.7 6.3L470 86l-6.3 1.7L462 94l-1.7-6.3L454 86l6.3-1.7zM77 101l1.2 4.8L83 107l-4.8 1.2L77 113l-1.2-4.8L71 107l4.8-1.2z"
          fill="white"
          opacity=".85"
        />
      </svg>
      {kind === "welcome" ? (
        <SampleCalendar found={found} />
      ) : kind === "shortcut" ? (
        <Keycaps shortcut={shortcut} />
      ) : (
        <div className="flex items-center gap-5 text-white">
          {[1, -1].map((side) => (
            <div
              key={side}
              className="flex items-center gap-1"
              style={{ order: side, transform: side === 1 ? "scaleX(-1)" : undefined }}
            >
              {Array.from({ length: 16 }, (_, i) => (
                <span
                  key={i}
                  className="w-1 rounded-full bg-white motion-safe:animate-pulse"
                  style={{
                    height: 4 + Math.abs(Math.sin(i * 1.1)) * i * 4,
                    opacity: 0.2 + i / 20,
                    animationDelay: i * 80 + "ms",
                  }}
                />
              ))}
            </div>
          ))}
          <div className="grid size-20 place-items-center rounded-full border border-white/70 bg-white/20 shadow-2xl ring-8 ring-white/15">
            <MicIcon className="size-10" />
          </div>
        </div>
      )}
    </div>
  );
}
