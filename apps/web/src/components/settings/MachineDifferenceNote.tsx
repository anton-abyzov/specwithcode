import type { ModelSelection } from "@specweave-studio/contracts";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import { machineValueGroups, type MachineValue } from "./machineDifference.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { useRunScopedPlan } from "./useScopedSettings";
import { planScopedSettingsPatch } from "./scopedSettings";

type ModelSettingKey = "defaultModelSelection" | "textGenerationModelSelection";

/**
 * Under a model row on a page that writes every machine (1709): when the
 * machines hold different models, say which machine runs which, offer each
 * value for every machine, or switch the page to one machine so a change
 * stays there. Machines that are not connected are named, since a write for
 * all of them cannot reach those.
 */
export function MachineDifferenceNote(props: {
  readonly settingKey: ModelSettingKey;
  /** What the row is called in the toast, such as "Default model". */
  readonly title: string;
}) {
  const tx = useTx();
  const { scope, search, targets, environments, environment, selectScope } = useSettingsScope();
  const { environments: named } = useNamedEnvironments();
  const run = useRunScopedPlan();
  if (scope.kind !== "all") return null;

  const words = (environmentId: string, selection: ModelSelection | null | undefined) => {
    if (!selection) return tx("Built-in choice");
    const machine = named.find((entry) => entry.environmentId === environmentId);
    const provider = machine?.serverConfig?.providers.find(
      (entry) => entry.instanceId === selection.instanceId,
    );
    const model = provider?.models.find((entry) => entry.slug === selection.model);
    return tx("{model} on {source}", {
      model: model?.name ?? selection.model,
      source: provider?.displayName ?? selection.instanceId,
    });
  };
  const values: MachineValue<ModelSelection | null>[] = targets.map((target) => {
    const value = (target.settings[props.settingKey] ?? null) as ModelSelection | null;
    return {
      environmentId: target.environmentId,
      label: target.label,
      value,
      words: words(target.environmentId, value),
    };
  });
  const groups = machineValueGroups(values);
  if (groups === null) return null;
  const offline = environments
    .filter((entry) => !targets.some((target) => target.environmentId === entry.environmentId))
    .map((entry) => entry.label);

  // A model goes to every machine only where its source is on and lists it.
  const missingOn = (value: ModelSelection | null) =>
    value === null
      ? []
      : targets
          .filter((target) => {
            const machine = named.find((entry) => entry.environmentId === target.environmentId);
            const provider = machine?.serverConfig?.providers.find(
              (entry) => entry.instanceId === value.instanceId,
            );
            return (
              !provider ||
              provider.enabled === false ||
              !provider.models.some((entry) => entry.slug === value.model)
            );
          })
          .map((target) => target.label);
  const useOnAll = (value: ModelSelection | null) =>
    void run(
      planScopedSettingsPatch(scope, environments, {
        [props.settingKey]: value,
      } as never),
      {
        title:
          offline.length > 0
            ? tx("{title} is the same on every connected machine", { title: tx(props.title) })
            : tx("{title} is the same on every machine", { title: tx(props.title) }),
      },
    );

  return (
    <div
      data-machine-difference={props.settingKey}
      className="mx-4 mb-3 rounded-md border border-border/70 bg-muted/30 px-3 py-2 text-xs"
    >
      <p className="font-medium text-foreground">
        {tx("Your machines use different models here.")}
      </p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {groups.map((group) => (
          <li
            key={group.environmentIds.join(",")}
            data-machine-difference-value
            className="flex flex-wrap items-center gap-x-2 gap-y-1"
          >
            <span className="min-w-0 flex-1 text-muted-foreground">
              <span className="text-foreground">{group.machines.join(", ")}</span>
              {": "}
              {group.words}
              {group.alike ? ` ${tx("(other settings)")}` : ""}
            </span>
            {missingOn(group.value).length > 0 ? (
              <span className="text-muted-foreground">
                {tx("Not available on {machines}", {
                  machines: missingOn(group.value).join(", "),
                })}
              </span>
            ) : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => useOnAll(group.value)}
              >
                {tx("Use this on all machines")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {offline.length > 0 ? (
        <p className="mt-1.5 text-muted-foreground">
          {tx("Not connected, so not updated: {machines}.", { machines: offline.join(", ") })}
        </p>
      ) : null}
      {environment ? (
        <div className="mt-2">
          <Button
            type="button"
            size="xs"
            variant="outline"
            data-machine-difference-this-machine
            onClick={() => selectScope({ ...search, machine: environment.environmentId })}
          >
            {tx("This machine only")}
          </Button>
          <span className="ms-1 text-muted-foreground">
            {tx("Shows {machine} alone, so a change stays there.", { machine: environment.label })}
          </span>
        </div>
      ) : null}
    </div>
  );
}
