/**
 * The Complex card's "Use Daily when Complex has no model" switch (1934). Built
 * like the Review card's "Review each finished increment" switch: a label
 * holding the switch, mixed words when machines differ, and an info tooltip
 * beside it. The empty card's own words are `complexEmptyNote` (firstRunModels.logic).
 */
import { useTx } from "../../i18n";
import { Switch } from "../ui/switch";
import type { MixedSwitchWords } from "./mixedSwitch.logic";
import { PolicyTooltip } from "./settingsLayout";

export const COMPLEX_DAILY_SWITCH_LABEL = "Use Daily when Complex has no model";

export const COMPLEX_DAILY_SWITCH_NOTE =
  "When the Complex track is empty, or none of its models can run, hard work starts on the first Daily model that can take it. Free models and sources billed per use are skipped. Off: hard work waits for a Complex model or a model you name.";

export function ComplexDailyFallbackSwitch(props: {
  /** The switch in the setting in view: on unless saved off. */
  readonly checked: boolean;
  /** The selected machines or checkouts differ: who is on, else null. */
  readonly mixedWords: MixedSwitchWords | null;
  readonly disabled?: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const tx = useTx();
  return (
    // The tooltip sits outside the label: a button inside it would take the label's click.
    <span className="flex items-center gap-1" data-complex-daily-switch>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        {tx(COMPLEX_DAILY_SWITCH_LABEL)}
        <Switch
          size="sm"
          mixed={props.mixedWords !== null}
          mixedWords={props.mixedWords}
          checked={props.mixedWords !== null ? false : props.checked}
          disabled={props.disabled}
          aria-label={tx(COMPLEX_DAILY_SWITCH_LABEL)}
          onCheckedChange={props.onCheckedChange}
        />
      </label>
      <PolicyTooltip label={`${tx("About")} ${tx(COMPLEX_DAILY_SWITCH_LABEL)}`}>
        {tx(COMPLEX_DAILY_SWITCH_NOTE)}
      </PolicyTooltip>
    </span>
  );
}
