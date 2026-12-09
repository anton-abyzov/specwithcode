import type { ServerSettings } from "@specweave-studio/contracts";

import { useLocale } from "../../i18n";
import { mixedSwitchWords, type MixedSwitchWords } from "./mixedSwitch.logic";
import { useProjectPartMode } from "./projectPartMode";
import { useSettingsScope } from "./SettingsScopeContext";

/**
 * Whether the selected targets disagree on one on/off value, and the words
 * that say who is on. For a switch whose value is one field of a larger
 * setting, so an unrelated field that differs does not make it mixed.
 */
export function useMixedSwitch(
  read: (settings: ServerSettings) => boolean,
): MixedSwitchWords | null {
  const { scope, targets = [] } = useSettingsScope();
  const locale = useLocale();
  // A project's model part shows the machine in view and names the others itself (1733).
  const part = useProjectPartMode();
  if (part !== null) return null;
  return mixedSwitchWords(
    targets.map((target) => ({ label: target.label, on: read(target.settings) })),
    scope?.kind === "project" || scope?.kind === "checkout" ? "project" : "machines",
    locale,
  );
}
