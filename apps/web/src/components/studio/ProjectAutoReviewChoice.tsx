import { useTx } from "../../i18n";
import { Toggle, ToggleGroup } from "../ui/toggle-group";

export type ProjectAutoReviewValue = "follow" | "on" | "off";

/**
 * A project's automatic review: follow the machine's global switch, or the
 * project's own On or Off (1733). Follow names what global resolves to, so
 * the row never needs a switch that can sit between two states.
 */
export function ProjectAutoReviewChoice(props: {
  readonly value: ProjectAutoReviewValue;
  /** What the global switch resolves to on the machine in view. */
  readonly globalOn: boolean;
  readonly disabled?: boolean;
  readonly onChange: (value: ProjectAutoReviewValue) => void;
}) {
  const tx = useTx();
  return (
    <ToggleGroup
      aria-label={tx("Automatic review")}
      value={[props.value]}
      disabled={props.disabled === true}
      onValueChange={(next) => {
        const value = next[0];
        if (value === "follow" || value === "on" || value === "off") props.onChange(value);
      }}
    >
      <Toggle value="follow" aria-label={tx("Follow global")}>
        {props.globalOn ? tx("Follow global (On)") : tx("Follow global (Off)")}
      </Toggle>
      <Toggle value="on">{tx("On")}</Toggle>
      <Toggle value="off">{tx("Off")}</Toggle>
    </ToggleGroup>
  );
}
