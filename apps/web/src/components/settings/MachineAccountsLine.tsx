import { useMemo } from "react";

import { useTx } from "../../i18n";
import { renderRich } from "../../i18n/rich";
import { machineColorProps, useKnownMachineIdentities } from "../../studio/machineIdentity";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { DetailLine } from "./DetailLine";
import { ACCOUNT_NOT_REPORTED, type MachineRowModel } from "./machinesSettings.logic";

/** Machines named on a row before the rest fold into "+N", so a long list never crowds it. */
const MAX_MACHINE_CHIPS = 2;

/**
 * The other machines signed in to the same account, as chips like a project's.
 * The rest fold into "+N", a button whose tooltip names them all; a screen
 * reader hears every name either way.
 */
function AccountAlsoOn({ names }: { names: readonly string[] }) {
  const tx = useTx();
  // The names come from the limits list, which names a machine as everywhere else;
  // a name two machines share gets no color rather than a wrong one.
  const known = useKnownMachineIdentities();
  const byName = useMemo(() => {
    const found = new Map<string, (typeof known)[number] | null>();
    for (const identity of known) {
      found.set(identity.name, found.has(identity.name) ? null : identity);
    }
    return found;
  }, [known]);
  const shown = names.slice(0, MAX_MACHINE_CHIPS);
  const rest = names.slice(MAX_MACHINE_CHIPS);
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="sr-only">
        {renderRich(tx("also on {value}"), { value: names.join(", ") })}
      </span>
      <span aria-hidden className="shrink-0">
        {tx("also on")}
      </span>
      {shown.map((name) => (
        <span
          key={name}
          aria-hidden
          {...machineColorProps(byName.get(name))}
          className="machine-chip min-w-0 max-w-32 truncate rounded-full border border-border/70 px-1.5 py-px text-foreground/80"
        >
          {name}
        </span>
      ))}
      {rest.length > 0 ? (
        <Tooltip>
          <TooltipTrigger
            delay={200}
            render={
              <button
                type="button"
                aria-label={`Same account on ${names.join(", ")}`}
                className="shrink-0 cursor-help rounded-full border border-border/70 px-1.5 py-px text-foreground/80 outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            +{rest.length}
          </TooltipTrigger>
          <TooltipPopup side="top" className="max-w-72">
            {renderRich(tx("Same account on {value}"), { value: names.join(", ") })}
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </span>
  );
}

/** The sign-ins a machine reports: on this machine's card, else in Connection details. */
export function AccountsLine({ accounts }: { accounts: MachineRowModel["accounts"] }) {
  const tx = useTx();
  return (
    <DetailLine label={tx("Accounts")}>
      {accounts === null ? (
        <p className="text-xs text-muted-foreground">{tx("Connect to see its accounts.")}</p>
      ) : accounts.length === 0 ? (
        <p className="text-xs text-muted-foreground">{tx("No account reported.")}</p>
      ) : (
        <ul className="space-y-0.5">
          {accounts.map((account) => (
            <li
              key={account.key}
              className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground"
            >
              <span className="min-w-0 truncate">
                <span className="text-foreground/80">{account.provider}</span> ·{" "}
                {account.identity === ACCOUNT_NOT_REPORTED
                  ? tx(ACCOUNT_NOT_REPORTED)
                  : account.identity}
              </span>
              {account.alsoOn.length > 0 ? <AccountAlsoOn names={account.alsoOn} /> : null}
            </li>
          ))}
        </ul>
      )}
    </DetailLine>
  );
}
