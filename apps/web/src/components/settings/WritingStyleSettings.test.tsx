// @vitest-environment jsdom
import * as Cause from "effect/Cause";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const runtime = vi.hoisted(() => ({
  status: null as any,
  google: null as any,
  slack: null as any,
  settings: { enabled: false, sources: { gmail: true, slack: true } },
  canWrite: true,
  environmentId: "m4",
  asked: [] as string[],
  confirm: vi.fn(),
  updateSettings: vi.fn(),
  commands: {
    learn: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  } as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, className }: any) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("../../confirmDialog", () => ({ requestConfirmDialog: runtime.confirm }));
vi.mock("../../state/entities", () => ({
  useServerConfigs: () =>
    new Map(
      ["m4", "m5"].map((id) => [
        id,
        { environment: { capabilities: { googleAccount: true, slack: true } } },
      ]),
    ),
}));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironmentId: () => "m4" }));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: (_environmentId: string | null, scope: string) =>
    scope === "settings:write" ? runtime.canWrite : true,
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: string | null) => {
    if (atom !== null) runtime.asked.push(atom);
    const data =
      atom === "writing-style-status"
        ? runtime.status
        : atom === "google-status"
          ? runtime.google
          : atom === "slack-status"
            ? runtime.slack
            : null;
    return { data, error: null, refresh: vi.fn() };
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    writingStyleStatus: () => "writing-style-status",
    googleAccountStatus: () => "google-status",
    slackStatus: () => "slack-status",
    learnWritingStyle: "learn",
    updateWritingStyle: "update",
    deleteWritingStyle: "remove",
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (name: string) => runtime.commands[name],
}));
vi.mock("./SettingsScopeContext", () => ({
  useOptionalSettingsScope: () => ({ environment: { environmentId: runtime.environmentId } }),
}));
vi.mock("./useScopedSettings", () => ({
  useScopedSettings: (select: (settings: any) => unknown) =>
    select({ writingStyle: runtime.settings }),
  useUpdateScopedSettings: () => runtime.updateSettings,
}));
vi.mock("./settingsLayout", () => ({
  SettingsPageContainer: ({ children }: any) => <main>{children}</main>,
  SettingsSection: ({ children }: any) => <section>{children}</section>,
}));

import { WritingStyleSettingsPanel } from "./WritingStyleSettings";

const emptyStatus = {
  enabled: false,
  sources: { gmail: true, slack: true },
  learnedAt: null,
  registers: [],
  outcomes: [],
};
const learnedStatus = {
  ...emptyStatus,
  enabled: true,
  learnedAt: "2026-12-16T15:30:00.000Z",
  registers: [
    {
      register: "email",
      source: "gmail",
      sourceLabel: "sam@example.test",
      sourceKey: "acct-1",
      sampleCount: 42,
      from: "2026-09-01",
      to: "2026-12-15",
      guide: "Short notes. Opens with Hi [name] in 70% of messages.",
      guideEdited: true,
      examples: [
        { id: "ex-1", text: "Hi [name], works for me. See you Tuesday." },
        { id: "ex-2", text: "Thanks, I'll take a look tonight." },
      ],
    },
    {
      register: "chat",
      source: "slack",
      sourceLabel: "Acme",
      sourceKey: "T1",
      sampleCount: 1,
      from: null,
      to: null,
      guide: "lowercase starts, no greeting.",
      guideEdited: false,
      examples: [],
    },
  ],
  outcomes: [
    { source: "gmail", used: 42, skipped: null },
    { source: "slack", used: 0, skipped: "Slack is not connected." },
  ],
};

let root: Root;
let container: HTMLDivElement;
const render = async () => {
  await act(async () => root.render(<WritingStyleSettingsPanel />));
};
const button = (label: string) =>
  [...container.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === label || node.getAttribute("aria-label") === label,
  ) as HTMLButtonElement | undefined;
const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
const typeInto = async (field: HTMLTextAreaElement, value: string) =>
  act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setValue.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  runtime.status = emptyStatus;
  runtime.google = { connected: true, accounts: [] };
  runtime.slack = { connectionState: "connected" };
  runtime.settings = { enabled: false, sources: { gmail: true, slack: true } };
  runtime.canWrite = true;
  runtime.environmentId = "m4";
  runtime.asked = [];
  runtime.confirm.mockReset();
  runtime.updateSettings.mockReset();
  for (const command of Object.values(runtime.commands)) {
    command.mockReset();
    command.mockResolvedValue({ _tag: "Success", value: learnedStatus });
  }
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("Writing style settings", () => {
  it("tells a person with nothing learned to turn it on and press Learn now", async () => {
    await render();
    expect(byTestId("writing-style-empty")!.textContent).toBe(
      "Nothing learned yet. Turn on Reference my writing style, then press Learn now.",
    );
    expect(button("Learn now")!.disabled).toBe(true);
    expect(byTestId("writing-style-learn")!.textContent).toContain("Turn on the switch first.");
    expect(byTestId("writing-style-profile")).toBeNull();
  });

  it("saves the switch and the source boxes through the machine's settings", async () => {
    await render();
    await act(async () =>
      (container.querySelector('[aria-label="Reference my writing style"]') as HTMLElement).click(),
    );
    expect(runtime.updateSettings).toHaveBeenCalledWith({ writingStyle: { enabled: true } });
    await act(async () =>
      (
        container.querySelector('[aria-label="Slack (your messages in channels)"]') as HTMLElement
      ).click(),
    );
    expect(runtime.updateSettings).toHaveBeenLastCalledWith({
      writingStyle: { sources: { slack: false } },
    });
  });

  it("keeps Learn now off until a source is ticked", async () => {
    runtime.settings = { enabled: true, sources: { gmail: false, slack: false } };
    await render();
    expect(button("Learn now")!.disabled).toBe(true);
    expect(byTestId("writing-style-learn")!.textContent).toContain("Tick at least one source.");
  });

  it("learns on the picked machine and says what each source gave", async () => {
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    await render();
    expect(byTestId("writing-style-empty")!.textContent).toBe(
      "Nothing learned yet. Press Learn now.",
    );
    await act(async () => button("Learn now")!.click());
    expect(runtime.commands.learn).toHaveBeenCalledWith({ environmentId: "m4", input: {} });
    const outcomes = [...container.querySelectorAll("[data-writing-style-outcome]")].map(
      (line) => line.textContent,
    );
    expect(outcomes).toEqual([
      "Gmail: 42 messages used.",
      "Slack: skipped. Slack is not connected.",
    ]);
    expect(byTestId("writing-style-profile")).not.toBeNull();
  });

  it("shows a refused learn under the button", async () => {
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    runtime.commands.learn!.mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new Error('Turn on "Reference my writing style" first.')),
    });
    await render();
    await act(async () => button("Learn now")!.click());
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(
      'Turn on "Reference my writing style" first.',
    );
  });

  it("shows each register's source, guide and examples", async () => {
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    await render();
    const email = container.querySelector('[data-writing-style-register="email"]')!;
    const chat = container.querySelector('[data-writing-style-register="chat"]')!;
    expect(email.querySelector("h3")!.textContent).toBe("Email");
    expect(chat.querySelector("h3")!.textContent).toBe("Chat messages");
    expect(email.querySelector("[data-writing-style-meta]")!.textContent).toMatch(
      /^sam@example\.test · 42 messages · .+2026 to .+2026$/,
    );
    expect(chat.querySelector("[data-writing-style-meta]")!.textContent).toBe("Acme · 1 message");
    expect(
      (email.querySelector('textarea[aria-label="Email style guide"]') as HTMLTextAreaElement)
        .value,
    ).toBe(learnedStatus.registers[0]!.guide);
    expect(email.textContent).toContain("Edited by you");
    expect(chat.textContent).not.toContain("Edited by you");
    expect([...email.querySelectorAll("blockquote")].map((quote) => quote.textContent)).toEqual([
      "Hi [name], works for me. See you Tuesday.",
      "Thanks, I'll take a look tonight.",
    ]);
    expect(container.textContent).toContain("Learned ");
  });

  it("saves an edited guide and removes one example", async () => {
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    await render();
    const email = container.querySelector('[data-writing-style-register="email"]')!;
    const save = () =>
      [...email.querySelectorAll("button")].find((node) => node.textContent === "Save");
    // Save shows only once the guide differs from what is stored.
    expect(save()).toBeUndefined();
    await typeInto(
      email.querySelector('textarea[aria-label="Email style guide"]') as HTMLTextAreaElement,
      "  Short and warm.  ",
    );
    expect(save()!.disabled).toBe(false);
    await act(async () => save()!.click());
    expect(runtime.commands.update).toHaveBeenCalledWith({
      environmentId: "m4",
      input: { register: "email", guide: "Short and warm." },
    });
    await act(async () => button("Remove example 2")!.click());
    expect(runtime.commands.update).toHaveBeenLastCalledWith({
      environmentId: "m4",
      input: { register: "email", removeExampleId: "ex-2" },
    });
  });

  it("deletes the profile only after the person confirms", async () => {
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    await render();
    runtime.confirm.mockResolvedValueOnce(false);
    await act(async () => button("Delete profile")!.click());
    expect(runtime.commands.remove).not.toHaveBeenCalled();
    runtime.confirm.mockResolvedValueOnce(true);
    await act(async () => button("Delete profile")!.click());
    expect(runtime.commands.remove).toHaveBeenCalledWith({ environmentId: "m4", input: {} });
    runtime.confirm.mockResolvedValueOnce(true);
    await act(async () => button("Delete the Chat messages style")!.click());
    expect(runtime.commands.remove).toHaveBeenLastCalledWith({
      environmentId: "m4",
      input: { register: "chat" },
    });
  });

  it("points to the integration a source needs when it is not connected", async () => {
    runtime.google = { connected: false, accounts: [{ connected: false }] };
    runtime.slack = { connectionState: "signed-out" };
    await render();
    const gmail = container.querySelector('[data-writing-style-hint="gmail"]')!;
    expect(gmail.textContent).toBe("Google account is not connected. Set up Google account");
    expect(gmail.querySelector("a")!.getAttribute("href")).toBe("/settings/google");
    expect(
      container.querySelector('[data-writing-style-hint="slack"] a')!.getAttribute("href"),
    ).toBe("/settings/integrations/slack");
  });

  it("never asks for the profile from a sign-in without settings:write", async () => {
    runtime.canWrite = false;
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    await render();
    expect(runtime.asked).not.toContain("writing-style-status");
    expect(byTestId("writing-style-owner-only")).not.toBeNull();
    expect(byTestId("writing-style-profile")).toBeNull();
    expect(button("Learn now")!.disabled).toBe(true);
    expect(
      container
        .querySelector('[aria-label="Reference my writing style"]')!
        .hasAttribute("data-disabled"),
    ).toBe(true);
  });

  it("never shows one machine's learned style or refusal after another machine is picked", async () => {
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    // The read failed or has not answered yet, so only the learn's answer holds the profile.
    runtime.status = null;
    await render();
    await act(async () => button("Learn now")!.click());
    expect(byTestId("writing-style-profile")).not.toBeNull();
    expect(byTestId("writing-style-outcomes")).not.toBeNull();

    // A machine this sign-in does not own: only the owner-only line.
    runtime.environmentId = "m5";
    runtime.canWrite = false;
    await render();
    expect(byTestId("writing-style-owner-only")).not.toBeNull();
    expect(byTestId("writing-style-profile")).toBeNull();
    expect(byTestId("writing-style-outcomes")).toBeNull();
    expect(byTestId("writing-style-learned-at")).toBeNull();

    // An owned machine with nothing read yet: still none of the first machine's profile.
    runtime.canWrite = true;
    await render();
    expect(byTestId("writing-style-profile")).toBeNull();
    expect(byTestId("writing-style-outcomes")).toBeNull();

    // A refusal on one machine is not shown on another.
    runtime.commands.learn!.mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new Error("Persi could not save the writing style.")),
    });
    await act(async () => button("Learn now")!.click());
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    runtime.environmentId = "m4";
    await render();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    // Back on the first machine, its own answer shows again.
    expect(byTestId("writing-style-profile")).not.toBeNull();
  });

  it("reads a source with too few messages as skipped, in muted text", async () => {
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    runtime.commands.learn!.mockResolvedValue({
      _tag: "Success",
      value: {
        ...emptyStatus,
        enabled: true,
        outcomes: [
          {
            source: "gmail",
            used: 2,
            skipped: "Only 2 usable messages were found; Persi needs at least 3.",
          },
        ],
      },
    });
    await render();
    await act(async () => button("Learn now")!.click());
    const line = container.querySelector('[data-writing-style-outcome="gmail"]')!;
    expect(line.textContent).toBe(
      "Gmail: skipped. Only 2 usable messages were found; Persi needs at least 3.",
    );
    expect(line.querySelector(".text-foreground")).toBeNull();
  });

  it("shows a refused save under that register's guide, not by Learn now", async () => {
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    runtime.commands.update!.mockResolvedValue({
      _tag: "Failure",
      cause: Cause.fail(new Error("The guide cannot hold an email address or a link.")),
    });
    await render();
    const chat = container.querySelector('[data-writing-style-register="chat"]')!;
    await typeInto(
      chat.querySelector('textarea[aria-label="Chat messages style guide"]') as HTMLTextAreaElement,
      "see acme.ca/x",
    );
    await act(async () =>
      [...chat.querySelectorAll("button")].find((node) => node.textContent === "Save")!.click(),
    );
    expect(chat.querySelector('[role="alert"]')!.textContent).toBe(
      "The guide cannot hold an email address or a link.",
    );
    expect(byTestId("writing-style-learn")!.querySelector('[role="alert"]')).toBeNull();
  });

  it("holds Learn now while a guide has unsaved edits, and spins only the Save pressed", async () => {
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    runtime.commands.update!.mockReturnValue(new Promise(() => {}));
    await render();
    expect(button("Learn now")!.disabled).toBe(false);
    const field = (register: string) =>
      container.querySelector(
        `[data-writing-style-register="${register}"] textarea`,
      ) as HTMLTextAreaElement;
    await typeInto(field("email"), "Short and warm.");
    await typeInto(field("chat"), "lowercase, short.");
    expect(button("Learn now")!.disabled).toBe(true);
    expect(byTestId("writing-style-learn")!.textContent).toContain(
      "Save or cancel your guide edits first.",
    );
    const saveIn = (register: string) =>
      [...container.querySelectorAll(`[data-writing-style-register="${register}"] button`)].find(
        (node) => node.textContent === "Save",
      )!;
    await act(async () => (saveIn("email") as HTMLButtonElement).click());
    expect(saveIn("email").querySelector("svg")).not.toBeNull();
    expect(saveIn("chat").querySelector("svg")).toBeNull();
  });

  it("moves focus to the next example's Remove after one is removed", async () => {
    runtime.status = learnedStatus;
    runtime.settings = { enabled: true, sources: { gmail: true, slack: true } };
    const email = learnedStatus.registers[0]!;
    runtime.commands.update!.mockResolvedValue({
      _tag: "Success",
      value: {
        ...learnedStatus,
        registers: [{ ...email, examples: email.examples.slice(1) }, learnedStatus.registers[1]],
      },
    });
    await render();
    const first = button("Remove example 1")!;
    first.focus();
    await act(async () => first.click());
    expect(document.activeElement).toBe(button("Remove example 1"));
    expect(document.activeElement?.closest("[data-writing-style-example]")?.textContent).toContain(
      "take a look tonight",
    );
  });
});
