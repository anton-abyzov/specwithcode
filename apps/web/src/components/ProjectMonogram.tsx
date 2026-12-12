import type { ProjectIconColor } from "@specweave-studio/contracts";
import { projectIconTileClassName } from "../projectIconColors";
import { cn } from "~/lib/utils";

const monogramSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Han, kana, Hangul and full-width forms run about one em wide, so two of
// them need a smaller size than two Latin capitals to stay inside the tile.
const WIDE_GLYPH =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\uFF00-\uFFE6]/u;
// The widest capitals: a pair of them overruns the tile in a wide interface font.
const WIDE_LETTER = /[MWmw\u0428\u0429\u0416\u042E\u0424\u041C]/iu;
const TILE_SHADE = "linear-gradient(135deg, rgb(255 255 255 / 0.14), rgb(0 0 0 / 0.24))";

function monogramMetrics(text: string) {
  const glyphs = Array.from(monogramSegmenter.segment(text), (part) => part.segment);
  if (glyphs.length <= 1) return { fontSize: 9.2, y: 11.3, letterSpacing: undefined };
  if (glyphs.some((glyph) => WIDE_GLYPH.test(glyph))) {
    return { fontSize: 6.4, y: 10.3, letterSpacing: undefined };
  }
  if (glyphs.some((glyph) => WIDE_LETTER.test(glyph))) {
    return { fontSize: 6.8, y: 10.5, letterSpacing: -0.3 };
  }
  return { fontSize: 7.6, y: 10.75, letterSpacing: -0.25 };
}

export function ProjectMonogram({
  text,
  color,
  className,
}: {
  readonly text: string;
  readonly color: ProjectIconColor;
  readonly className?: string | undefined;
}) {
  const metrics = monogramMetrics(text);
  // Wrapped like the emoji and Lucide branches so the monogram sits where an
  // <img> favicon would. Menu items, buttons and the like pull every bare svg
  // in with [&_svg]:-mx-0.5 to trim the padding stroke icons carry, and this
  // tile has no such padding.
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex size-4 shrink-0 items-center justify-center", className)}
    >
      <svg
        viewBox="0 0 16 16"
        className={cn(
          "size-full overflow-hidden rounded-[25%] font-sans select-none",
          projectIconTileClassName(color),
        )}
        style={{ backgroundImage: TILE_SHADE }}
      >
        <text
          x="8"
          y={metrics.y}
          textAnchor="middle"
          fill="currentColor"
          fontSize={metrics.fontSize}
          fontWeight="600"
          letterSpacing={metrics.letterSpacing}
          textRendering="geometricPrecision"
        >
          {text}
        </text>
      </svg>
    </span>
  );
}
