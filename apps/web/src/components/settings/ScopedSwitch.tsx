import type { ServerSettings } from "@specweave-studio/contracts";
import type { ComponentProps } from "react";

import { Switch } from "../ui/switch";
import { mixedSwitchWords } from "./mixedSwitch.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { useScopedSettingsMixed } from "./useScopedSettings";

/**
 * A switch for a server setting that renders the mixed state when the
 * selected targets disagree on `settingKeys`: it names which machines (or
 * which copies of the project) are on, and a click turns it on everywhere.
 */
export function ScopedSwitch({
  settingKeys,
  checked,
  ...props
}: ComponentProps<typeof Switch> & { settingKeys: readonly (keyof ServerSettings)[] }) {
  const mixed = useScopedSettingsMixed(settingKeys);
  const { scope, targets = [] } = useSettingsScope();
  const key = settingKeys[0];
  const words =
    mixed && key !== undefined && settingKeys.length === 1
      ? mixedSwitchWords(
          targets.flatMap((target) => {
            const value: unknown = target.settings[key];
            return typeof value === "boolean" ? [{ label: target.label, on: value }] : [];
          }),
          scope?.kind === "project" || scope?.kind === "checkout" ? "project" : "machines",
        )
      : null;
  return <Switch {...props} mixed={mixed} mixedWords={words} checked={mixed ? false : checked} />;
}
