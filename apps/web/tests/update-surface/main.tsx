// Settings > Machines > Updates over fictional machines (1730): this Mac's own update switches
// and card, then three other machines' cards. Together they show "Include pre-releases" on
// (this Mac, which runs a pre-release), off by default (Office Mac), on (Build box) and on a
// machine whose Persi predates the setting (Old Linux box). Nothing here talks to a server.
import { createRoot } from "react-dom/client";

import { ManagedUpdatesSection } from "../../src/components/settings/ManagedUpdatesSection";
import { UpdatePreferencesSection } from "../../src/components/settings/UpdatePreferencesSection";
import { setLocalePreference } from "../../src/i18n";
import { DESKTOP_UPDATE_STATE, OTHER_MACHINES } from "./mocks";
import "./fixture.css";

document.documentElement.classList.toggle(
  "dark",
  new URLSearchParams(location.search).get("theme") === "dark",
);
setLocalePreference("en");

const serviceState = {
  status: "up-to-date",
  identity: "this-mac",
  installedVersion: "1.2.6",
  availableVersion: null,
  downloadedVersion: null,
  checkedAt: "2026-12-17T16:50:00.000Z",
  quietSince: null,
  message: null,
  lastInstall: null,
  pendingInstall: null,
};
let preferences = {
  checkAutomatically: true,
  downloadAutomatically: true,
  installAutomatically: true,
  restartWhenIdle: true,
  forceInstallAfterMinutes: 2,
  pauseWorkAfterMinutes: 10,
};
// The desktop shell's update calls, answered in memory. The verifier counts the checks.
const checks = { app: 0, service: 0 };
Object.assign(window, {
  fixtureChecks: checks,
  desktopBridge: {
    getUpdateState: async () => DESKTOP_UPDATE_STATE,
    onUpdateState: () => () => undefined,
    checkForUpdate: async () => {
      checks.app += 1;
      return { checked: true, state: DESKTOP_UPDATE_STATE };
    },
    getUpdatePreferences: async () => preferences,
    setUpdatePreferences: async (patch: Partial<typeof preferences>) => {
      preferences = { ...preferences, ...patch };
      return preferences;
    },
    getServiceUpdateState: async () => serviceState,
    onServiceUpdateState: () => () => undefined,
    checkServiceUpdate: async () => {
      checks.service += 1;
      return serviceState;
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto flex max-w-3xl flex-col gap-4 p-6" data-fixture-ready>
    <h1 className="text-lg font-semibold">Updates</h1>
    <section data-fixture-machine="this-mac" className="flex flex-col">
      <UpdatePreferencesSection />
    </section>
    <h2 className="text-sm font-medium text-muted-foreground">Other machines</h2>
    {OTHER_MACHINES.map((machine) => (
      <section key={machine.environmentId} data-fixture-machine={machine.environmentId}>
        <ManagedUpdatesSection
          environmentId={machine.environmentId as never}
          label={machine.label}
          reachable
        />
      </section>
    ))}
  </main>,
);
