import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { RelayPhoneRecord } from "@specweave-studio/contracts/relay";

// The phones card as the Machines page draws it, with the real rows and layout;
// only the state the rows read (session, relay, Team rules, router) is mocked.
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ hash: "", state: {} }),
}));
vi.mock("~/cloud/publicConfig", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/cloud/publicConfig")>()),
  hasCloudPublicConfig: () => true,
}));
vi.mock("~/cloud/managedRelayState", () => ({
  useManagedRelayPhones: vi.fn(),
  removeManagedRelayPhoneCommand: {},
}));
vi.mock("~/hooks/useSettings", () => ({
  usePrimarySettingsAvailable: () => true,
  PRIMARY_SETTINGS_UNAVAILABLE_MESSAGE: "",
}));
vi.mock("~/state/environments", () => ({
  useEnvironment: () => ({ label: "sams-mbp.local" }),
  usePrimaryEnvironmentId: () => "m4",
}));
vi.mock("~/state/session", () => ({
  useEnvironmentScope: () => true,
  useEnvironmentsWithScope: () => new Set(),
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("~/studio/machineNickname", () => ({
  useMachineNickname: () => "Sam's MacBook Pro",
  useCustomMachineNickname: () => null,
  useMachineNameHolder: () => () => null,
}));
vi.mock("~/teamRules/useTeamRules", () => ({ useTeamRules: () => ({ summary: null }) }));
vi.mock("~/teamRules/teamRulesView", () => ({ teamRulesReachLock: () => null }));
vi.mock("./SettingsScopeContext", () => ({ useOptionalSettingsScope: () => null }));
vi.mock("./SettingInheritance", () => ({ SettingInheritance: () => null }));
vi.mock("./SettingsScopeSentence", () => ({ SettingsScopeSentence: () => null }));
vi.mock("./MachineSummary", () => ({
  isPendingMachineStep: (step: { kind: string }) =>
    step.kind === "sign-in" || step.kind === "turn-on" || step.kind === "add-phone",
  MachineNextStepHead: () => null,
  MachineSetupState: () => null,
  NEXT_STEP_FRAME_CLASS: "",
}));
vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("./useScopedSettings", () => ({
  useClearScopedSettings: () => vi.fn(),
  useClearProjectOverrides: () => vi.fn(),
}));

import { useManagedRelayPhones } from "~/cloud/managedRelayState";
import type { MachineSetup } from "./MachineSummary";
import { PhoneConnectSettings } from "./PhoneConnectSettings";

const NOW = Date.parse("2026-12-11T17:00:00.000Z");
const HOUR = 3_600_000;

function phone(overrides: Partial<RelayPhoneRecord> & { deviceId: string }): RelayPhoneRecord {
  return {
    label: "iPhone",
    platform: "ios",
    model: "iPhone Duo",
    appVersion: "0.1.9",
    iosMajorVersion: 27,
    bundleId: "com.specwithcode.ios",
    phoneGroup: null,
    lastSeenAt: new Date(NOW - 7 * HOUR).toISOString(),
    current: false,
    ...overrides,
  };
}

/** A store build and a dev build on one iPhone Duo, plus an older phone. */
function phones(phoneGroup: string | null): Array<RelayPhoneRecord> {
  return [
    phone({ deviceId: "store", phoneGroup }),
    phone({
      deviceId: "dev",
      bundleId: "com.specwithcode.ios.dev",
      lastSeenAt: new Date(NOW - 9 * HOUR).toISOString(),
      phoneGroup,
    }),
    phone({
      deviceId: "old",
      model: "iPhone 16 Pro",
      appVersion: "0.1.4",
      iosMajorVersion: 26,
      lastSeenAt: "2026-11-28T18:00:00.000Z",
    }),
  ];
}

const setup: MachineSetup = {
  connect: { kind: "on", account: "sam@example.com" },
  connectLocked: false,
  lock: null,
  phones: 2,
  step: { kind: "done" },
  error: null,
  retry: vi.fn(),
  busy: false,
  signIn: vi.fn(),
  turnOn: vi.fn(),
  dismissPhoneStep: vi.fn(),
};

function render(list: Array<RelayPhoneRecord>): string {
  vi.mocked(useManagedRelayPhones).mockReturnValue({
    data: list,
    error: null,
    accountId: "acct",
    refresh: vi.fn(),
  } as never);
  return renderToStaticMarkup(<PhoneConnectSettings setup={setup} />);
}

function rowTitles(html: string): Array<string> {
  return [...html.matchAll(/<h3[^>]*><span[^>]*><span class="truncate">([^<]*)<\/span>/g)].map(
    (match) => match[1]!,
  );
}

/** With PHONE_GROUPS_SHOT_DIR set, writes each card as a page for a screenshot. */
function shot(name: string, html: string) {
  const dir = process.env.PHONE_GROUPS_SHOT_DIR;
  if (!dir) return;
  NodeFS.mkdirSync(dir, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(dir, `${name}.card.html`), html);
}

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Phones list", () => {
  it("shows each install as its own phone when the relay sends no phone group", () => {
    const html = render(phones(null));
    shot("phones-before", html);
    expect(rowTitles(html)).toEqual(["iPhone Duo", "iPhone Duo", "iPhone 16 Pro"]);
    expect(html).toContain("App 0.1.9 (dev build)");
    expect(html).not.toContain("data-phone-installs");
  });

  it("shows the store and dev builds on one phone as one row with a line per app", () => {
    const html = render(phones("4f2a9c1e7b3d5a60"));
    shot("phones-after", html);
    expect(rowTitles(html)).toEqual(["iPhone Duo", "iPhone 16 Pro"]);
    expect(html).toContain("iOS 27 · 2 apps");
    expect(html).toContain("Persi · App 0.1.9 · Last seen 7 hours ago");
    expect(html).toContain("Persi Dev · App 0.1.9 · Last seen 9 hours ago");
    expect(html.match(/>Remove<\/button>/g)).toHaveLength(3);
  });
});
