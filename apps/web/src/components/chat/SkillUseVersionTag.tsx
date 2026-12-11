/**
 * The version a timeline skill row ran at (1781 AC-06), from the stamp the
 * server put on the tool item when it arrived. Any provider's skill use
 * carries the stamp, so a Gemini activation or a Copilot skill call gets the
 * tag as well as Claude's Skill tool. Nothing shows without a recorded
 * version or hash.
 */
import type { SkillUseStamp } from "@specweave-studio/contracts";

import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { shortSkillDigest, skillVersionLabel } from "./SkillsUsedMenu.logic";

/** The stamp on a tool item, or null when it has none. */
export function skillUseStampOf(
  item: { readonly type: string; readonly skillUse?: SkillUseStamp | undefined } | undefined,
): SkillUseStamp | null {
  if (!item || (item.type !== "dynamic_tool" && item.type !== "command_execution")) return null;
  return item.skillUse ?? null;
}

/** "v3.1.1", or the short hash when the skill file names no version; null when neither is known. */
export function skillUseTagText(stamp: SkillUseStamp | null): string | null {
  if (stamp === null) return null;
  if (stamp.version) return skillVersionLabel({ version: stamp.version, versionRecorded: true });
  return shortSkillDigest(stamp.digest);
}

export function SkillUseVersionTag(props: {
  readonly item:
    | { readonly type: string; readonly skillUse?: SkillUseStamp | undefined }
    | undefined;
  readonly className?: string;
}) {
  const stamp = skillUseStampOf(props.item);
  const text = skillUseTagText(stamp);
  if (stamp === null || text === null) return null;
  const digest = shortSkillDigest(stamp.digest);
  const description = [
    `${stamp.name} at use`,
    stamp.version ? skillVersionLabel({ version: stamp.version, versionRecorded: true }) : null,
    digest ? `hash ${digest}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "shrink-0 rounded-sm border border-border px-1 text-2xs text-muted-foreground tabular-nums",
              !stamp.version && "font-mono",
              props.className,
            )}
            data-skill-use-version={text}
          />
        }
      >
        <span className="sr-only">Version at use </span>
        {text}
      </TooltipTrigger>
      <TooltipPopup side="top">{description}</TooltipPopup>
    </Tooltip>
  );
}
