/**
 * How a viewing device is named on this machine's prompt, banner and lists.
 *
 * A device this machine's server linked to one of the owner's machines comes
 * with that machine as the server's own records name it: "M5", its fleet
 * label as a detail, its colour. Then that is the name shown. Every other
 * device keeps the name on the approved list. Names say who; they decide
 * nothing, and all of it is still text from outside, cleaned before use.
 */
import type { ScreenShareViewerMachine } from "@specweave-studio/contracts";

/** The app's machine colours as plain hex: these pages have no stylesheet of the app's. */
export const MACHINE_COLOR_HEX: Readonly<Record<string, string>> = {
  violet: "#7357e6",
  teal: "#0e8177",
  amber: "#a8650a",
  rose: "#cc3a66",
  blue: "#2f6fd6",
  green: "#2f8040",
  orange: "#c2561a",
  slate: "#5d6878",
};

/** The hex for a colour id, or undefined for one this build does not know. Never the id itself. */
export const machineColorHex = (color: string | undefined): string | undefined =>
  color !== undefined && Object.hasOwn(MACHINE_COLOR_HEX, color)
    ? MACHINE_COLOR_HEX[color]
    : undefined;

const MAX_ID_LENGTH = 150;
const MAX_NAME_LENGTH = 80;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim().length > 0 && value.length <= max ? value : undefined;

/**
 * The machine in a message or a stored entry, or undefined when there is none
 * or it does not read. A machine that does not read costs the device its
 * machine name only: the device, its grant and its session stay as they are.
 */
export const parseViewerMachine = (value: unknown): ScreenShareViewerMachine | undefined => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const machine = value as Record<string, unknown>;
  const environmentId = text(machine.environmentId, MAX_ID_LENGTH);
  const name = text(machine.name, MAX_NAME_LENGTH);
  if (environmentId === undefined || name === undefined) return undefined;
  const detail = text(machine.detail, MAX_NAME_LENGTH);
  const color = text(machine.color, 32);
  return {
    environmentId,
    name,
    ...(detail === undefined ? {} : { detail }),
    ...(color === undefined ? {} : { color }),
  };
};

export interface NamedViewer {
  readonly label: string;
  readonly shortId: string;
  readonly machine?: ScreenShareViewerMachine | undefined;
}

/** The short name: the machine's when the device is linked to one, else the approved name. */
export const viewerName = (viewer: Pick<NamedViewer, "label" | "machine">): string =>
  viewer.machine?.name ?? viewer.label;

const comparable = (name: string) =>
  name
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/**
 * A claim as the banner shows it: no quotes or parentheses, which could look like the banner's
 * own quoting or the ID that follows. Undefined when nothing is left.
 */
export const bannerClaimText = (claimed: string | undefined): string | undefined => {
  if (claimed === undefined) return undefined;
  const cleaned = claimed.replace(/["\u2018\u2019\u201c\u201d()]/g, "");
  return comparable(cleaned).length > 0 ? cleaned : undefined;
};

/**
 * What an unlinked device calls itself, for the banner beside its approved name (1519 AC-52):
 * only when it says something other than that name, compared as the banner would show it. A
 * linked device is named by its machine, so its claim is not repeated there. The claim stays a
 * claim: the banner labels it as one.
 */
export const bannerClaimOf = (viewer: {
  readonly label: string;
  readonly claimedLabel?: string | undefined;
  readonly machine?: ScreenShareViewerMachine | undefined;
}): string | undefined => {
  if (viewer.machine !== undefined) return undefined;
  const shown = bannerClaimText(viewer.claimedLabel);
  if (shown === undefined) return undefined;
  return comparable(shown) !==
    comparable(viewer.label.replace(/["\u2018\u2019\u201c\u201d()]/g, ""))
    ? viewer.claimedLabel
    : undefined;
};

/** The name, the detail and the ID as separate parts, for a page that styles each. */
export const viewerParts = (
  viewer: NamedViewer,
): { readonly name: string; readonly detail?: string; readonly shortId: string } => ({
  name: viewerName(viewer),
  ...(viewer.machine?.detail === undefined ? {} : { detail: viewer.machine.detail }),
  shortId: viewer.shortId,
});

/** A viewer's name as a list or a page keeps it: the machine is there or the key is not. */
export interface KeptViewer {
  readonly label: string;
  readonly shortId: string;
  readonly machine?: ScreenShareViewerMachine;
}

/** What this machine's lists, prompt and banner keep of a viewer. */
export const namedViewerOf = (device: NamedViewer): KeptViewer => ({
  label: device.label,
  shortId: device.shortId,
  ...(device.machine === undefined ? {} : { machine: device.machine }),
});
