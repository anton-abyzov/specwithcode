// Stand-ins for the server state, the settings scope, the router and the desktop shell (1807).
// The cards and the Tracks page are the app's own; only what they read and save is faked.
import { useEffect, useState, type ReactNode } from "react";

import { providers, settings } from "./fixtureData";

const environment = {
  environmentId: "mac",
  serverConfig: { providers, settings, environment: { capabilities: { emptyComplexTrack: true } } },
};
export const EMPTY_SERVER_PROVIDERS: ReadonlyArray<never> = [];
export const serverEnvironment = { refreshProviders: {} };
export const useAtomCommand = () => async () => undefined;
export const useEnvironments = () => ({ environments: [environment] });
export const usePrimaryEnvironmentId = () => "mac";
export const ensureLocalApi = () => ({ shell: { openExternal: async () => undefined } });
export const useSettingsScope = () => ({
  scope: { kind: "environment" },
  target: { environmentId: "mac" },
});
export const useOptionalSettingsScope = useSettingsScope;
export const useScopedSettings = () => settings;
export const useScopedSettingsMixed = () => false;
export const useUpdateScopedSettings = () => () => undefined;
// The info button the page draws, with its words as a hover title; no popup machinery.
export const PolicyTooltip = (props: { readonly label?: string; readonly children: string }) => (
  <span
    role="img"
    aria-label={props.label}
    title={props.children}
    className="inline-flex size-4 items-center justify-center rounded-full border border-muted-foreground/50 text-3xs text-muted-foreground"
  >
    i
  </span>
);
export const SETTINGS_PICKER_TRIGGER_CLASSNAME = "";
export function useRelativeTimeTick(intervalMs = 1_000) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return nowMs;
}
export const ProviderModelPicker = () => (
  <span className="text-xs text-muted-foreground">Add model</span>
);
export const Link = (props: { readonly children?: ReactNode; readonly className?: string }) => (
  <a href="#" className={props.className}>
    {props.children}
  </a>
);
export const fixtureEnvironment = environment;
// Imported by modules on the path that the page never calls.
export const environmentServerConfigsAtom = null;
export const useEnvironment = () => environment;
export const useParams = () => ({});
