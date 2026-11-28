/**
 * A device's name where this machine lists it. One linked to one of the
 * owner's machines reads as that machine: a square of its colour, its name in
 * that colour and, when the name is a nickname, the fleet label after it. The
 * colour never stands alone. Every other device reads as it was approved.
 */
import { MACHINE_COLOR_IDS, type MachineColorId } from "@specweave-studio/contracts";

export interface DeviceMachine {
  readonly environmentId: string;
  readonly name: string;
  readonly detail?: string | undefined;
  readonly color?: string | undefined;
}

/** A colour id this build knows, or undefined: an unknown one is shown without colour. */
export const knownMachineColor = (color: string | undefined): MachineColorId | undefined =>
  (MACHINE_COLOR_IDS as ReadonlyArray<string>).includes(color ?? "")
    ? (color as MachineColorId)
    : undefined;

/** The one line a sentence uses for the device: "M5 (Office Mac)" or the approved name. */
export const deviceNameText = (label: string, machine: DeviceMachine | undefined): string =>
  machine === undefined
    ? label
    : machine.detail === undefined
      ? machine.name
      : `${machine.name} (${machine.detail})`;

export function DeviceName({
  label,
  machine,
}: {
  /** The name on this machine's approved list. */
  readonly label: string;
  readonly machine?: DeviceMachine | undefined;
}) {
  if (machine === undefined) return <span className="min-w-0 truncate">{label}</span>;
  const color = knownMachineColor(machine.color);
  return (
    <span
      className="machine-mark inline-flex min-w-0 items-center gap-1.5"
      data-device-machine={machine.environmentId}
      {...(color === undefined ? {} : { "data-machine-color": color })}
    >
      {color === undefined ? null : (
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-xs"
          style={{ background: "var(--machine)" }}
        />
      )}
      <span className="truncate font-medium">{machine.name}</span>
      {machine.detail === undefined ? null : (
        <span className="truncate font-normal text-muted-foreground">{machine.detail}</span>
      )}
    </span>
  );
}
