import type { Ref, SVGProps } from "react";
import {
  JARVIS_MARK,
  JARVIS_MARK_SMALL,
  JARVIS_TONES,
  type JarvisMarkShape,
  type JarvisMarkTone,
} from "./askPersiMarkPaths";

/** The mark's viewBox, and the centre of its pointer in those units. */
export const MARK_VIEW_BOX = JARVIS_MARK.viewBox;
export const CHEVRON_CENTER = JARVIS_MARK.cursorCentre;

/** At rest the pointer waits in the bubble; listening shows voice bars; acting turns it gold. */
export type AskPersiMarkState = "idle" | "listening" | "active";

function Parts({
  shape,
  tone,
  state,
  away,
  chevron,
}: {
  shape: JarvisMarkShape;
  tone: JarvisMarkTone;
  state: AskPersiMarkState;
  away: boolean;
  chevron: Ref<SVGGElement> | undefined;
}) {
  const active = state === "active";
  const ink = active ? tone.activeCursor : tone.cursor;
  return (
    <>
      <path data-bubble="" fill={active ? tone.activeBubble : tone.bubble} d={shape.bubble} />
      <g
        ref={chevron}
        data-chevron=""
        style={{ transformBox: "view-box" }}
        opacity={state === "listening" || away ? 0 : undefined}
      >
        <path fill={ink} d={shape.cursor} />
      </g>
      {state === "listening" && <path data-voice="" fill={ink} d={shape.voice} />}
    </>
  );
}

/**
 * The Persi Jarvis mark, a speech bubble holding a pointer, for the feature's button, setup and
 * settings. It follows the app theme. `small` draws the 16 unit master, for 16 px and 32 px; the
 * regular master is for 24 px and up. `lightChevron` and `darkChevron` reach the two pointers so a
 * caller can lean them.
 */
export function AskPersiMark({
  lightChevron,
  darkChevron,
  small = false,
  pointerAway = false,
  state = "idle",
  ...props
}: SVGProps<SVGSVGElement> & {
  readonly lightChevron?: Ref<SVGGElement>;
  readonly darkChevron?: Ref<SVGGElement>;
  readonly small?: boolean;
  /** The pointer has left the mark: the bubble waits for it. */
  readonly pointerAway?: boolean;
  readonly state?: AskPersiMarkState;
}) {
  const shape = small ? JARVIS_MARK_SMALL : JARVIS_MARK;
  const box = shape.viewBox;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      xmlns="http://www.w3.org/2000/svg"
      overflow="visible"
      {...props}
      data-persi-mark=""
      data-state={state}
    >
      <g className="dark:hidden">
        <Parts
          shape={shape}
          tone={JARVIS_TONES.light}
          state={state}
          away={pointerAway}
          chevron={lightChevron}
        />
      </g>
      <g className="hidden dark:block">
        <Parts
          shape={shape}
          tone={JARVIS_TONES.dark}
          state={state}
          away={pointerAway}
          chevron={darkChevron}
        />
      </g>
    </svg>
  );
}

/** The pointer alone, centred on 0,0 and `size` units tall, for the character that leaves the mark. */
export function Chevron({ size, fill }: { size: number; fill: string }) {
  const scale = size / JARVIS_MARK.cursorHeight;
  return (
    <g transform={`scale(${scale}) translate(${-CHEVRON_CENTER.x} ${-CHEVRON_CENTER.y})`}>
      <path fill={fill} d={JARVIS_MARK.cursor} />
    </g>
  );
}

/** The mark's colours on a light and a dark ground, and the gold it turns while acting. */
export const MARK_TONES = {
  light: { bubble: JARVIS_TONES.light.bubble, ink: JARVIS_TONES.light.cursor },
  dark: { bubble: JARVIS_TONES.dark.bubble, ink: JARVIS_TONES.dark.cursor },
  gold: JARVIS_TONES.dark.activeBubble,
} as const;
