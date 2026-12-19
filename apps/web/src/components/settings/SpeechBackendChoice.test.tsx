import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { act, useState, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../i18n", () => {
  const tx = (text: string, values?: Record<string, string>): string =>
    text.replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? "");
  return { useTx: () => tx };
});
vi.mock("./settingsLayout", () => ({
  SettingsSection: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SettingsRow: (props: {
    title: ReactNode;
    description?: ReactNode;
    control?: ReactNode;
    children?: ReactNode;
  }) => (
    <section>
      <h3>{props.title}</h3>
      <div>{props.description}</div>
      {props.control}
      {props.children}
    </section>
  ),
}));
vi.mock("../ui/button", () => ({
  Button: (props: React.ComponentProps<"button">) => <button type="button" {...props} />,
}));
vi.mock("../ui/input", () => ({
  Input: ({
    size: _size,
    font: _font,
    ...props
  }: React.ComponentProps<"input"> & { font?: string }) => <input {...props} />,
}));
vi.mock("../ui/radio-group", () => ({
  RadioGroup: (props: {
    "aria-label": string;
    value: string;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) => (
    <div
      role="radiogroup"
      aria-label={props["aria-label"]}
      data-value={props.value}
      data-change={props.onValueChange}
    >
      {props.children}
    </div>
  ),
  Radio: ({ value }: { value: string }) => <span data-radio={value} />,
}));

import type { LiveAgentPlanVoiceCheck } from "@specweave-studio/shared/liveAgent/voiceSession";

import * as jarvisSpeech from "./jarvisSpeech";
import { OPENAI_KEYS_URL, OPENAI_PLAN_LIMITS_URL } from "./jarvisSpeech";
import type { HandsBridge } from "./liveAgentBridge";
import { planVoiceCheckNote, SpeechBackendChoice, usePlanVoiceCheck } from "./SpeechBackendChoice";

const SECRET = "sk-test-SYNTHETIC-0000";
const PLANNER_KEY_LINE = "Uses the OpenAI API key saved for the model.";
const NO_KEY_LINE =
  "Add an OpenAI API key for speech. Until then, speech recognition runs on this Mac.";

// The fallback and price lines name what really happens and the setting the cap really has.
const FALLBACK_LINE =
  "When OpenAI cannot transcribe a request, Persi Jarvis uses speech recognition on this Mac for that request and shows a note.";
const LIVE_PRICE_LINE =
  "$0.05 a minute while the session is open, billed to your OpenAI API key, not your ChatGPT plan. It counts toward the spend cap per session.";
const LIVE_FALLBACK_LINE =
  "When GPT-Live cannot run, Persi Jarvis uses speech recognition and the voice on this Mac for the rest of the session and shows a note.";
const PRICE_LINE =
  "An OpenAI API key is required. Audio costs $0.017 per minute, outside the session cap.";

let renderer: ReactTestRenderer;

/** Renders the row over an in-memory config that a save patches, as the server would. */
async function render(
  initial: Partial<LiveAgentConfig>,
  cloud: boolean,
  live = false,
  /** ChatGPT voice: its build switch and the desktop bridge that reads and runs its check. */
  plan: { readonly on: boolean; readonly bridge?: HandsBridge } = { on: false },
) {
  const save = vi.fn(async (_patch: LiveAgentConfigPatch) => true);
  function Harness() {
    const [config, setConfig] = useState<LiveAgentConfig>({
      ...LIVE_AGENT_DEFAULT_CONFIG,
      ...initial,
    });
    const planCheck = usePlanVoiceCheck(plan.bridge ?? ({} as HandsBridge), plan.on);
    return (
      <SpeechBackendChoice
        config={config}
        busy={false}
        cloud={cloud}
        live={live}
        plan={plan.on}
        planCheck={planCheck}
        save={async (patch) => {
          await save(patch);
          const { speechApiKey, ...rest } = patch;
          setConfig((current) => ({
            ...current,
            ...rest,
            ...(speechApiKey === undefined ? {} : { hasSpeechKey: speechApiKey !== "" }),
          }));
          return true;
        }}
      />
    );
  }
  await act(async () => {
    renderer = create(<Harness />);
  });
  return save;
}

const text = () => JSON.stringify(renderer.toJSON());
const hosts = (match: (node: ReactTestInstance) => boolean) =>
  renderer.root.findAll((node) => typeof node.type === "string" && match(node));
const groupNamed = (label: string) =>
  hosts((node) => node.props.role === "radiogroup" && node.props["aria-label"] === label)[0];
const group = () => groupNamed("Speech to text")!;
const radios = (label: string) =>
  groupNamed(label)!
    .findAll((node) => typeof node.props["data-radio"] === "string")
    .map((node) => node.props["data-radio"] as string);
const choose = (value: string) => act(async () => group().props["data-change"](value));
const click = (label: string) =>
  act(async () =>
    hosts((node) => node.type === "button" && node.children.join("") === label)[0]!.props.onClick(),
  );

describe("SpeechBackendChoice", () => {
  it("states this Mac with no choice when cloud speech is off, even for a saved OpenAI choice", async () => {
    await render({ speechBackend: "openai-realtime" }, false);
    expect(text()).toContain("On this Mac");
    expect(text()).not.toContain("OpenAI");
    expect(hosts((node) => node.props.role === "radiogroup")).toHaveLength(0);
    expect(hosts((node) => node.type === "button" || node.type === "input")).toHaveLength(0);
  });

  it("starts on this Mac and switches to OpenAI only by its option", async () => {
    const save = await render({}, true);
    expect(group().props["data-value"]).toBe("apple");
    expect(text()).not.toContain("OpenAI API key for speech");
    expect(text()).toContain(PRICE_LINE);
    expect(text()).toContain("A ChatGPT subscription does not cover it.");
    expect(text()).toContain("OpenAI receives audio");
    expect(save).not.toHaveBeenCalled();
    await choose("openai-realtime");
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechBackend: "openai-realtime" });
    expect(group().props["data-value"]).toBe("openai-realtime");
    expect(text()).toContain("OpenAI API key for speech");
    expect(text()).toContain("OpenAI real-time transcription (GPT-Live Transcribe)");
    expect(text()).toContain(PRICE_LINE);
    expect(text()).toContain(FALLBACK_LINE);
    await choose("apple");
    expect(save).toHaveBeenLastCalledWith({ speechBackend: "apple" });
    expect(text()).not.toContain("OpenAI API key for speech");
  });

  it("names the key speech uses in each key state", async () => {
    await render({ speechBackend: "openai-realtime", provider: "openai", hasKey: false }, true);
    expect(text()).toContain(NO_KEY_LINE);
    await render({ speechBackend: "openai-realtime", provider: "openai", hasKey: true }, true);
    expect(text()).toContain(PLANNER_KEY_LINE);
    expect(text()).not.toContain(NO_KEY_LINE);
    await render({ speechBackend: "openai-realtime", provider: "codex-plan", hasKey: true }, true);
    expect(text()).toContain(NO_KEY_LINE);
    await render(
      { speechBackend: "openai-realtime", provider: "openai", hasKey: true, hasSpeechKey: true },
      true,
    );
    expect(text()).toContain("Removing it switches speech to the model’s OpenAI API key.");
    expect(text()).not.toContain(PLANNER_KEY_LINE);
  });

  // M3-06: on the plan, a saved OpenAI key is named as the one that pays, never asked for again.
  it("names a borrowed OpenAI key on the plan and what removing speech's own key does", async () => {
    const plan = {
      speechBackend: "openai-realtime",
      provider: "codex-plan",
      hasKey: false,
    } as const;
    await render({ ...plan, hasDecisionsKey: true, speechKeyFrom: "decisions" }, true);
    expect(text()).toContain("Uses the OpenAI API key saved for action risk checks.");
    expect(text()).toContain("No separate key saved");
    expect(text()).not.toContain("No key saved");
    expect(text()).not.toContain(NO_KEY_LINE);
    await render({ ...plan, hasEarlierOpenAIKey: true, speechKeyFrom: "model" }, true);
    expect(text()).toContain("Uses the OpenAI API key saved earlier for an OpenAI model.");
    await render(
      { ...plan, hasSpeechKey: true, hasDecisionsKey: true, speechKeyFrom: "speech" },
      true,
    );
    expect(text()).toContain(
      "Removing it switches speech to the OpenAI API key saved for action risk checks.",
    );
    // An older server names no source: the key for checks never paid there, as before.
    await render({ ...plan, hasDecisionsKey: true }, true);
    expect(text()).toContain(NO_KEY_LINE);
  });

  it("says why speech needs a key, what the choice is and where a key is made", async () => {
    const anchors = () => hosts((node) => node.type === "a");
    const links = () => anchors().map((node) => node.props.href);
    await render({ provider: "codex-plan", hasKey: true }, true);
    expect(text()).not.toContain("GPT-Live voice conversation");
    expect(links()).toEqual([]);
    await choose("openai-realtime");
    expect(text()).toContain(
      "Your ChatGPT plan keeps running the model. It cannot pay for this transcription choice",
    );
    expect(text()).toContain("This choice needs an OpenAI API key, billed separately.");
    expect(text()).toContain("It is not a GPT-Live voice conversation");
    expect(text()).toContain(NO_KEY_LINE);
    expect(links()).toEqual([OPENAI_KEYS_URL, OPENAI_PLAN_LIMITS_URL]);
    for (const anchor of anchors())
      expect(anchor.props).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
    // On the plan with a speech key saved: the reason stays, the link to make a key goes.
    await render(
      {
        speechBackend: "openai-realtime",
        provider: "codex-plan",
        hasKey: true,
        hasSpeechKey: true,
      },
      true,
    );
    expect(text()).toContain("Speech uses this key.");
    expect(text()).toContain("It cannot pay for this transcription choice");
    expect(links()).toEqual([OPENAI_PLAN_LIMITS_URL]);
    // A key that can pay is named before any audio is sent, and the link to make one goes away.
    await render({ speechBackend: "openai-realtime", provider: "openai", hasKey: true }, true);
    expect(text()).toContain(PLANNER_KEY_LINE);
    expect(text()).toContain(PRICE_LINE);
    expect(text()).toContain("separately from any ChatGPT plan");
    expect(text()).not.toContain("Your ChatGPT plan keeps running the model");
    expect(links()).toEqual([OPENAI_PLAN_LIMITS_URL]);
  });

  it("keeps a saved speech key removable after switching back to this Mac", async () => {
    const save = await render({ speechBackend: "apple", hasSpeechKey: true }, true);
    expect(group().props["data-value"]).toBe("apple");
    expect(text()).toContain("OpenAI API key for speech");
    expect(text()).toContain("Not used now: speech runs on this Mac.");
    expect(text()).toContain(PRICE_LINE);
    await click("Remove");
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechApiKey: "" });
    expect(text()).not.toContain("OpenAI API key for speech");
  });

  it("saves only the speech key, never shows it, and can remove it", async () => {
    const save = await render({ speechBackend: "openai-realtime" }, true);
    await click("Add key");
    const field = hosts((node) => node.type === "input" && node.props.type === "password")[0]!;
    await act(async () => field.props.onChange({ target: { value: SECRET } }));
    const form = hosts((node) => node.type === "form")[0]!;
    await act(async () => form.props.onSubmit({ preventDefault() {} }));
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechApiKey: SECRET });
    expect(text()).not.toContain(SECRET);
    expect(text()).toContain("Saved");
    await click("Remove");
    expect(save).toHaveBeenLastCalledWith({ speechApiKey: "" });
    expect(text()).toContain("No key saved");
  });

  it("hides GPT-Live voice while its switch is off, and a saved choice reads as this Mac", async () => {
    await render({ speechBackend: "openai-live", liveModel: "gpt-live-1.1" }, true, false);
    expect(radios("Speech to text")).toEqual(["apple", "openai-realtime"]);
    expect(group().props["data-value"]).toBe("apple");
    expect(groupNamed("GPT-Live model")).toBeUndefined();
    expect(text()).not.toContain("GPT-Live voice");
    expect(text()).not.toContain("$0.05");
    // With no other choice offered either, the row only says where speech runs.
    await render({ speechBackend: "openai-live" }, false, false);
    expect(hosts((node) => node.props.role === "radiogroup")).toHaveLength(0);
    expect(text()).not.toContain("GPT-Live");
  });

  it("offers GPT-Live voice with its price only by its own option, and keeps this Mac the default", async () => {
    const save = await render({ provider: "anthropic", hasKey: true }, true, true);
    expect(radios("Speech to text")).toEqual(["apple", "openai-realtime", "openai-live"]);
    expect(group().props["data-value"]).toBe("apple");
    expect(text()).toContain("GPT-Live voice");
    expect(text()).toContain(
      "OpenAI GPT-Live listens to you. With Speak replies on, it also speaks Persi's answers. Persi still plans and acts.",
    );
    expect(text()).toContain(LIVE_PRICE_LINE);
    expect(groupNamed("GPT-Live model")).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    await choose("openai-live");
    expect(save).toHaveBeenCalledExactlyOnceWith({ speechBackend: "openai-live" });
    expect(group().props["data-value"]).toBe("openai-live");
    expect(text()).toContain("OpenAI API key for speech");
    expect(text()).toContain(NO_KEY_LINE);
    expect(text()).toContain("OpenAI bills at least 15 seconds of every session.");
    expect(text()).toContain(LIVE_FALLBACK_LINE);
    expect(text()).not.toContain(FALLBACK_LINE);
    // Speak replies is off by default: GPT-Live then only listens. The row says so and offers it,
    // and nothing turns it on but that click.
    expect(text()).toContain("Speak replies is off, so GPT-Live only listens.");
    expect(save).toHaveBeenCalledTimes(1);
    await click("Turn on Speak replies");
    expect(save).toHaveBeenLastCalledWith({ speak: true });
    expect(save).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain("Turn on Speak replies");
    expect(text()).not.toContain("Speak replies is off");
    // No speed claim: the measurement does not back one.
    expect(text()).not.toMatch(/fast|speed|experimental|beta/i);
  });

  describe("ChatGPT voice", () => {
    const LABEL = "ChatGPT voice, on your ChatGPT plan";
    const DETAIL =
      "ChatGPT voice hears you, and the voice on this Mac speaks Persi's answers. It uses your ChatGPT sign-in in Codex. Persi still plans and acts.";
    const PLAN_LINE =
      "Uses your ChatGPT plan's voice allowance, not an API key. Persi cannot see how much is left.";
    const status = (
      state: LiveAgentPlanVoiceCheck["state"],
      version: string | null = "0.177.3",
    ) => ({
      ok: true as const,
      value: { state, version, checkedAtMs: state === "passed" ? 1 : null },
    });
    /** A bridge whose check answers `read` when read and `ran` when run. */
    const checkBridge = (read: unknown, ran: unknown = read) =>
      ({
        planVoiceCheck: vi.fn(async (run: boolean) => (run ? ran : read)),
      }) as unknown as HandsBridge & { planVoiceCheck: ReturnType<typeof vi.fn> };

    it("is hidden while its switch is off, and a saved choice reads as this Mac", async () => {
      const bridge = checkBridge(status("passed"));
      await render({ speechBackend: "chatgpt-voice" }, true, true, { on: false, bridge });
      expect(radios("Speech to text")).toEqual(["apple", "openai-realtime", "openai-live"]);
      expect(group().props["data-value"]).toBe("apple");
      expect(text()).not.toContain("ChatGPT voice");
      // Nothing is read, and no check runs, for a choice the build does not offer.
      expect(bridge.planVoiceCheck).not.toHaveBeenCalled();
      await render({ speechBackend: "chatgpt-voice" }, false, false, { on: false, bridge });
      expect(hosts((node) => node.props.role === "radiogroup")).toHaveLength(0);
    });

    it("cannot be chosen until its check passed, and only a click runs the check", async () => {
      const bridge = checkBridge(status("needed"), status("passed"));
      const save = await render({}, false, false, { on: true, bridge });
      expect(radios("Speech to text")).toEqual(["apple", "chatgpt-voice"]);
      expect(group().props["data-value"]).toBe("apple");
      expect(text()).toContain(LABEL);
      expect(text()).toContain(`${DETAIL} ${PLAN_LINE}`);
      expect(text()).toContain("Works with Codex 0.177.3.");
      expect(text()).toContain(
        "Check ChatGPT voice before you use it. The check uses a little of your plan's voice allowance and no microphone.",
      );
      // Opening Settings only reads the last result: a check uses plan allowance.
      expect(bridge.planVoiceCheck.mock.calls).toEqual([[false]]);
      await choose("chatgpt-voice");
      expect(save).not.toHaveBeenCalled();
      expect(group().props["data-value"]).toBe("apple");

      await click("Check ChatGPT voice");
      expect(bridge.planVoiceCheck.mock.calls).toEqual([[false], [true, expect.any(Function)]]);
      expect(text()).toContain("ChatGPT voice passed its check on this Mac with Codex 0.177.3.");
      await choose("chatgpt-voice");
      expect(save).toHaveBeenCalledExactlyOnceWith({ speechBackend: "chatgpt-voice" });
      expect(group().props["data-value"]).toBe("chatgpt-voice");
      expect(text()).toContain(
        "When ChatGPT voice cannot serve a request, Persi Jarvis uses speech recognition and the voice on this Mac for it and shows a note.",
      );
      expect(text()).toContain("Speak replies is off, so replies show as text.");
      // No API key, no GPT-Live model and no price: the plan pays.
      expect(text()).not.toContain("OpenAI API key for speech");
      expect(groupNamed("GPT-Live model")).toBeUndefined();
      expect(text()).not.toContain("$");
      expect(text()).toContain("Check again");
    });

    it("keeps a saved choice shown as chosen when the check no longer covers this Mac, and says how to stop it", async () => {
      const STALE =
        "ChatGPT voice is still chosen, but its check has not passed on this Mac as it is now. Check again, or choose On this Mac.";
      for (const answer of [
        status("needed"),
        status("failed"),
        status("untested_version", "0.178.0"),
        { ok: true as const, value: { state: "passed" } },
        { ok: false as const, error: "unavailable" },
      ]) {
        const save = await render({ speechBackend: "chatgpt-voice" }, false, false, {
          on: true,
          bridge: checkBridge(answer),
        });
        // Nothing moves a saved choice back to this Mac, so the row never claims it did.
        expect(group().props["data-value"]).toBe("chatgpt-voice");
        expect(text()).toContain(STALE);
        await choose("apple");
        expect(save).toHaveBeenCalledExactlyOnceWith({ speechBackend: "apple" });
        expect(text()).not.toContain(STALE);
      }
      await render({ speechBackend: "chatgpt-voice" }, false, false, {
        on: true,
        bridge: checkBridge(status("passed")),
      });
      expect(group().props["data-value"]).toBe("chatgpt-voice");
      expect(text()).not.toContain(STALE);
    });

    it("says plainly when Codex is missing, signed out, on an unchecked version or cannot check", async () => {
      const cases: ReadonlyArray<readonly [unknown, string]> = [
        [
          status("codex_missing", null),
          "ChatGPT voice needs the Codex CLI on this Mac. Install it in Settings > Providers > Codex, then check again.",
        ],
        [
          status("signed_out", "0.177.3"),
          "Codex is not signed in. Run codex login in Terminal, choose Sign in with ChatGPT, then check again.",
        ],
        [
          status("not_chatgpt"),
          "Codex is not signed in with ChatGPT. Run codex login in Terminal, choose Sign in with ChatGPT, then check again.",
        ],
        [
          status("untested_version", "0.178.0"),
          "Codex 0.178.0 was not checked with ChatGPT voice, so it is off.",
        ],
        [
          status("not_isolated"),
          "ChatGPT voice is off. Persi turns off your Codex MCP servers for voice, but one would still start, your Codex config.toml changes its realtime settings, or a .env file in the Codex home folder could add an API key. Rename any MCP server whose name has a character other than letters, digits, hyphens and underscores, such as a dot. Remove those realtime settings or the .env file, then check again.",
        ],
        [
          status("failed"),
          "The last check did not pass, so ChatGPT voice is off. You can check again.",
        ],
        // A version that is not a plain release is never shown; nor is an unread answer.
        [
          {
            ok: true as const,
            value: { state: "untested_version", version: "<b>", checkedAtMs: null },
          },
          "Persi could not read the ChatGPT voice check. Try again.",
        ],
      ];
      for (const [answer, note] of cases) {
        await render({}, false, false, { on: true, bridge: checkBridge(answer) });
        expect(text()).toContain(note);
        expect(group().props["data-value"]).toBe("apple");
      }
      // A desktop build without the check: the choice shows, cannot be made, and has no button.
      const save = await render({}, false, false, { on: true, bridge: {} as HandsBridge });
      expect(text()).toContain(
        "This version of the Persi app cannot check ChatGPT voice yet, so it cannot be chosen.",
      );
      expect(hosts((node) => node.type === "button")).toHaveLength(0);
      await choose("chatgpt-voice");
      expect(save).not.toHaveBeenCalled();
    });

    it("shows each step of a running check, then why it did not pass", async () => {
      let step: (name: string) => void = () => undefined;
      let finish: (value: unknown) => void = () => undefined;
      const bridge = {
        planVoiceCheck: vi.fn((run: boolean, onStep?: (name: string) => void) => {
          if (!run) return Promise.resolve(status("needed"));
          step = onStep ?? (() => undefined);
          return new Promise((resolve) => {
            finish = resolve;
          });
        }),
      } as unknown as HandsBridge;
      await render({}, false, false, { on: true, bridge });
      await click("Check ChatGPT voice");
      expect(text()).toContain("Checking ChatGPT voice. This takes about 20 seconds");
      for (const [name, shown] of [
        ["starting", "Checking ChatGPT voice: starting Codex"],
        ["connecting", "Checking ChatGPT voice: connecting"],
        ["listening", "Checking ChatGPT voice: playing a test sentence"],
        ["stopping", "Checking ChatGPT voice: stopping"],
      ] as const) {
        await act(async () => step(name));
        expect(text()).toContain(shown);
      }
      // A step name the app does not know changes nothing.
      await act(async () => step("acting"));
      expect(text()).toContain("Checking ChatGPT voice: stopping");
      await act(async () =>
        finish({
          ok: true,
          value: { state: "failed", version: "0.177.3", checkedAtMs: 3, failure: "not_heard" },
        }),
      );
      expect(text()).toContain(
        "The last check did not pass: ChatGPT voice did not hear the test sentence as it was said. You can check again.",
      );
      await choose("chatgpt-voice");
      expect(group().props["data-value"]).toBe("apple");
    });

    it("drops a slow read that answers after a check the person ran", async () => {
      let answerRead: (value: unknown) => void = () => undefined;
      const bridge = {
        planVoiceCheck: vi.fn((run: boolean) =>
          run
            ? Promise.resolve(status("passed"))
            : new Promise((resolve) => {
                answerRead = resolve;
              }),
        ),
      } as unknown as HandsBridge;
      await render({}, false, false, { on: true, bridge });
      expect(text()).toContain("Reading the ChatGPT voice check");
      expect(hosts((node) => node.type === "button")[0]!.props.disabled).toBe(true);
      // The button is held while the read runs; a click that still arrives runs the check.
      await act(async () => hosts((node) => node.type === "button")[0]!.props.onClick());
      await act(async () => answerRead(status("needed")));
      expect(text()).toContain("ChatGPT voice passed its check on this Mac");
    });

    it("keeps to the copy rules: no build words, brands, speed, price or model name", () => {
      const tx = (phrase: string, values?: Record<string, string>) =>
        phrase.replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? "");
      const notes = (
        [
          "passed",
          "needed",
          "failed",
          "codex_missing",
          "signed_out",
          "not_chatgpt",
          "untested_version",
          "not_isolated",
        ] as const
      ).map((state) =>
        planVoiceCheckNote(
          { kind: "read", check: { state, version: "0.177.3", checkedAtMs: null } },
          tx,
        ),
      );
      const failures = (
        ["start", "credits", "limit_reached", "connect", "not_heard", "handoff", "stop"] as const
      ).map((failure) =>
        planVoiceCheckNote(
          {
            kind: "read",
            check: { state: "failed", version: "0.177.3", checkedAtMs: 1, failure },
          },
          tx,
        ),
      );
      const steps = (["starting", "connecting", "listening", "stopping"] as const).map((step) =>
        planVoiceCheckNote({ kind: "checking", last: null, step }, tx),
      );
      // Every failed step has its own sentence.
      expect(new Set(failures).size).toBe(failures.length);
      const all = [
        ...failures,
        ...steps,
        jarvisSpeech.PLAN_VOICE_LABEL,
        jarvisSpeech.PLAN_VOICE_DETAIL,
        jarvisSpeech.planVoiceBilling(tx),
        jarvisSpeech.planVoiceConsent(tx),
        jarvisSpeech.planVoiceFallback(tx),
        jarvisSpeech.planVoiceTested(tx),
        ...notes,
        planVoiceCheckNote({ kind: "unsupported" }, tx),
        planVoiceCheckNote({ kind: "failed" }, tx),
      ];
      expect(jarvisSpeech.PLAN_VOICE_LABEL).toBe("ChatGPT voice, on your ChatGPT plan");
      for (const line of all) {
        expect(line).not.toMatch(
          /experimental|beta|studio|specwithcode|fast|speed|gpt-live|\$|\u2014/i,
        );
        expect(line).not.toMatch(/claude|gemini|anthropic/i);
      }
      // The consent names its own recipient, and says the account is whichever Codex uses.
      expect(jarvisSpeech.planVoiceConsent(tx)).toBe(
        "Microphone audio streams to OpenAI ChatGPT voice for the whole open session, not only during requests. Persi uses whichever ChatGPT account Codex is signed in to.",
      );
    });
  });
});
