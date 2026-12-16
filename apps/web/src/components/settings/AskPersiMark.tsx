import type { Ref, SVGProps } from "react";
import { CHEVRON, MOON, ORBIT, PLANET, PLANET_RIM, UNDERSCORE } from "./askPersiMarkPaths";

/** The mark's viewBox, and the centre of its chevron in those units. */
export const MARK_VIEW_BOX = { x: 12.6, y: 89.2, w: 486.7, h: 333.5 } as const;
export const CHEVRON_CENTER = { x: 178, y: 216.6 } as const;

// The colours PersiMark uses on a light and a dark ground. The planet is always gold.
type Tone = { readonly orbit: string; readonly ink: string; readonly rim: string };
const LIGHT: Tone = { orbit: "#6D4FB5", ink: "#2C1170", rim: "#9A6200" };
const DARK: Tone = { orbit: "#A88CF6", ink: "#F4F0FF", rim: "#FFC24D" };
const GOLD = "#FFC24D";

function Parts({ tone, chevron }: { tone: Tone; chevron: Ref<SVGGElement> | undefined }) {
  return (
    <>
      <path fill={tone.orbit} fillRule="evenodd" d={ORBIT} />
      <g ref={chevron} data-chevron="" style={{ transformBox: "view-box" }}>
        <path fill={tone.ink} fillRule="evenodd" d={CHEVRON} />
      </g>
      <path fill={tone.ink} fillRule="evenodd" d={UNDERSCORE} />
      <path fill={tone.orbit} fillRule="evenodd" d={MOON} />
      <path fill={tone.rim} fillRule="evenodd" d={PLANET_RIM} />
      <path fill={GOLD} fillRule="evenodd" d={PLANET} />
    </>
  );
}

/**
 * The Persi mark with its chevron as a separate group, for Ask Persi's button. It follows the app
 * theme. `lightChevron` and `darkChevron` reach the two chevrons so a caller can lean them.
 */
export function AskPersiMark({
  lightChevron,
  darkChevron,
  ...props
}: SVGProps<SVGSVGElement> & {
  readonly lightChevron?: Ref<SVGGElement>;
  readonly darkChevron?: Ref<SVGGElement>;
}) {
  const box = MARK_VIEW_BOX;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
      xmlns="http://www.w3.org/2000/svg"
      overflow="visible"
      {...props}
      data-persi-mark=""
    >
      <g className="dark:hidden">
        <Parts tone={LIGHT} chevron={lightChevron} />
      </g>
      <g className="hidden dark:block">
        <Parts tone={DARK} chevron={darkChevron} />
      </g>
    </svg>
  );
}

/** The chevron alone, centred on 0,0 and `size` units tall, for the character that leaves the mark. */
export function Chevron({ size, fill }: { size: number; fill: string }) {
  const scale = size / 245;
  return (
    <g transform={`scale(${scale}) translate(${-CHEVRON_CENTER.x} ${-CHEVRON_CENTER.y})`}>
      <path fill={fill} fillRule="evenodd" d={CHEVRON} />
    </g>
  );
}

export const MARK_TONES = { light: LIGHT, dark: DARK, gold: GOLD } as const;
