import { getDesktopSnapShotBridge } from "../../lib/desktopSnapShot";
import type {
  ClientSettingsPatch,
  DesktopQuickAskState,
  QuickAskPosition,
  QuickAskSize,
  QuickAskTarget,
  SnapShotKeyChord,
  SnapShotShortcut,
} from "@specweave-studio/contracts";
import { isModifierPairShortcut } from "@specweave-studio/contracts";
import { useCallback, useEffect, useState } from "react";

import {
  useAideEnabled,
  useClientSettings,
  useUpdateClientSettings,
} from "../../hooks/useSettings";
import { useTx } from "../../i18n";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useQuickAskMachines } from "../quickAsk/useQuickAsk";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SelectButton } from "../ui/select";
import { Switch } from "../ui/switch";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SettingsUnavailableGroup,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { useSnapShotShortcutRecorder } from "./useSnapShotShortcutRecorder";

const THIS_MACHINE = "this-machine";

/** A key is saved trimmed, so the recorder's space character is spelled out. */
export function quickAskChordForSaving(chord: SnapShotKeyChord): SnapShotKeyChord {
  return chord.key === " " ? { ...chord, key: "space" } : chord;
}
/** The saved chord as the key labels read it. */
export function quickAskChordForDisplay(chord: SnapShotKeyChord): SnapShotKeyChord {
  return chord.key === "space" ? { ...chord, key: " " } : chord;
}

function Choice<Value extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  readonly label: string;
  readonly value: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
  readonly disabled?: boolean;
}) {
  const current = options.find((option) => option.value === value)?.label ?? "";
  return (
    <Menu>
      <MenuTrigger
        aria-label={`${label}: ${current}`}
        render={<SelectButton size="sm" />}
        className="w-auto min-w-0"
        disabled={disabled}
      >
        {current}
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup value={value} onValueChange={(next) => onChange(next as Value)}>
          {options.map((option) => (
            <MenuRadioItem key={option.value} closeOnClick value={option.value}>
              {option.label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/**
 * Settings → App → Quick ask (1678): the pop-up a global shortcut opens over any app. Every row
 * is saved on this device.
 */
export function QuickAskSettings() {
  const tx = useTx();
  const settings = useClientSettings();
  const updateSettings = useUpdateClientSettings();
  const assistantEnabled = useAideEnabled();
  const machines = useQuickAskMachines();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const available = typeof bridge?.getQuickAskState === "function";
  const [state, setState] = useState<DesktopQuickAskState | null>(null);
  const [shortcutError, setShortcutError] = useState<string | null>(null);

  useEffect(() => {
    if (!available) return;
    let alive = true;
    void bridge
      ?.getQuickAskState?.()
      .then((next) => {
        if (alive) setState(next);
      })
      .catch(() => undefined);
    const stop = bridge?.onQuickAskStateChanged?.((next) => setState(next));
    return () => {
      alive = false;
      stop?.();
    };
  }, [available, bridge]);

  const save = useCallback(
    (patch: ClientSettingsPatch) => {
      void Promise.resolve(updateSettings(patch)).catch(() => undefined);
    },
    [updateSettings],
  );

  const recordShortcut = useCallback(
    (recorded: SnapShotShortcut) => {
      if (isModifierPairShortcut(recorded)) return;
      const chord = quickAskChordForSaving(recorded);
      setShortcutError(null);
      void (async () => {
        const availability = await bridge?.checkQuickAskShortcut?.(chord);
        if (availability && !availability.available) {
          setShortcutError(availability.message ?? tx("This shortcut cannot be used."));
          return;
        }
        save({ quickAskShortcut: chord });
      })().catch(() => setShortcutError(tx("This shortcut cannot be used.")));
    },
    [bridge, save, tx],
  );
  // Recording releases every app shortcut, which only the main window may ask for.
  const canRecord = getDesktopSnapShotBridge() !== undefined;
  const recorder = useSnapShotShortcutRecorder({
    shortcut: quickAskChordForDisplay(settings.quickAskShortcut),
    disabled: !available || !settings.quickAskEnabled || !canRecord,
    allowModifierPairs: false,
    subject: "Quick ask",
    onRecord: recordShortcut,
    onStart: () => setShortcutError(null),
    onError: setShortcutError,
  });

  const enabled = settings.quickAskEnabled;
  const otherMachines = machines.filter(
    (machine) => machine.environmentId !== primaryEnvironmentId,
  );
  const machineValue =
    settings.quickAskMachine !== null &&
    otherMachines.some((machine) => machine.environmentId === settings.quickAskMachine)
      ? settings.quickAskMachine
      : THIS_MACHINE;
  const shortcutStatus =
    shortcutError ??
    (enabled && state !== null && !state.shortcutRegistered
      ? (state.shortcutMessage ?? tx("No shortcut is active."))
      : !canRecord && available
        ? tx("Change the shortcut in the main window.")
        : undefined);

  return (
    <SettingsPageContainer>
      <SettingsSection id="quick-ask" title="Quick ask">
        <SettingsUnavailableGroup
          message={available ? undefined : tx("Quick ask is part of the desktop app.")}
        >
          <SettingsRow
            {...searchableSetting("quick-ask-enabled")}
            description="A small window over any app: press the shortcut, type or speak, press Enter."
            control={
              <>
                {enabled && available ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => void bridge?.showQuickAsk?.().catch(() => undefined)}
                  >
                    {tx("Open now")}
                  </Button>
                ) : null}
                <Switch
                  checked={enabled}
                  disabled={!available}
                  aria-label={tx("Enable Quick ask")}
                  onCheckedChange={(checked) => save({ quickAskEnabled: checked })}
                />
              </>
            }
          />
          {enabled && available ? (
            <>
              <SettingsRow
                {...searchableSetting("quick-ask-shortcut")}
                description="Works in every app. It also opens from the app menu and the tray icon."
                status={shortcutStatus}
                control={state?.shortcutSupported === false ? null : recorder.input}
              />
              <SettingsRow
                {...searchableSetting("quick-ask-target")}
                description={
                  assistantEnabled
                    ? "Persi remembers you and your work. A plain chat has no memory."
                    : "Persi is turned off on this machine, so messages go to a plain chat."
                }
                control={
                  <Choice<QuickAskTarget>
                    label={tx("Send to")}
                    value={assistantEnabled ? settings.quickAskTarget : "chat"}
                    disabled={!assistantEnabled}
                    options={[
                      { value: "assistant", label: "Persi" },
                      { value: "chat", label: tx("Plain chat") },
                    ]}
                    onChange={(quickAskTarget) => save({ quickAskTarget })}
                  />
                }
              />
              {otherMachines.length > 0 ? (
                <SettingsRow
                  {...searchableSetting("quick-ask-machine")}
                  description="Where a new conversation starts. You can change it in the pop-up each time."
                  control={
                    <Choice<string>
                      label={tx("Machine")}
                      value={machineValue}
                      options={[
                        { value: THIS_MACHINE, label: tx("This machine") },
                        ...otherMachines.map((machine) => ({
                          value: machine.environmentId,
                          label: machine.label,
                        })),
                      ]}
                      onChange={(value) =>
                        save({ quickAskMachine: value === THIS_MACHINE ? null : value })
                      }
                    />
                  }
                />
              ) : null}
              <SettingsRow
                {...searchableSetting("quick-ask-position")}
                description="It always opens on the display the pointer is on."
                control={
                  <Choice<QuickAskPosition>
                    label={tx("Position")}
                    value={settings.quickAskPosition}
                    options={[
                      { value: "upper-third", label: tx("Upper third") },
                      { value: "center", label: tx("Center") },
                      { value: "last", label: tx("Where I left it") },
                    ]}
                    onChange={(quickAskPosition) => save({ quickAskPosition })}
                  />
                }
              />
              <SettingsRow
                {...searchableSetting("quick-ask-size")}
                description="How wide the pop-up is."
                control={
                  <Choice<QuickAskSize>
                    label={tx("Size")}
                    value={settings.quickAskSize}
                    options={[
                      { value: "compact", label: tx("Compact") },
                      { value: "regular", label: tx("Regular") },
                      { value: "large", label: tx("Large") },
                    ]}
                    onChange={(quickAskSize) => save({ quickAskSize })}
                  />
                }
              />
              <SettingsRow
                {...searchableSetting("quick-ask-glass")}
                description="Shows the desktop blurred through the pop-up. Follows the system's Reduce transparency."
                status={
                  state !== null && !state.glassSupported
                    ? tx("This desktop has no glass material; the pop-up is solid.")
                    : undefined
                }
                control={
                  <Switch
                    checked={settings.quickAskGlass && state?.glassSupported !== false}
                    disabled={state?.glassSupported === false}
                    aria-label={tx("Glass background")}
                    onCheckedChange={(checked) => save({ quickAskGlass: checked })}
                  />
                }
              />
            </>
          ) : null}
        </SettingsUnavailableGroup>
      </SettingsSection>
    </SettingsPageContainer>
  );
}
