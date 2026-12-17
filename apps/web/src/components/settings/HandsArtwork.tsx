import shortcutArt from "../../assets/hands-shortcut.webp";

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

export function HandsArtwork({ shortcut }: { shortcut: string }) {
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
      <Keycaps shortcut={shortcut} />
    </div>
  );
}
