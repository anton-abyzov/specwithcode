// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { DesktopBridge } from "@specweave-studio/contracts";

const state = vi.hoisted(() => ({
  frame: null as null | ((frame: Float32Array) => void),
  close: vi.fn(),
  openMicrophone: vi.fn(),
}));
vi.mock("../env", () => ({ isElectron: true }));
vi.mock("../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: Record<string, unknown>) => unknown) =>
    select({ voiceCallsAllowed: true, dictationLanguage: "", dictationMode: "toggle" }),
  useUpdateClientSettings: () => vi.fn(),
}));
vi.mock("../studio/voiceCallAudio", () => ({
  openCallMicrophone: (...args: unknown[]) => state.openMicrophone(...args),
}));
vi.mock("./studio/CoordinatorQuestionCard", () => ({ COORDINATOR_PROMPT_ID: "project-prompt" }));
vi.mock("./studio/VoiceCall", () => ({
  useVoiceSetupPercent: () => null,
  VoiceConsentDialog: () => null,
}));
vi.mock("./ui/tooltip", () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({
    render,
    children,
  }: {
    render: React.ReactElement;
    children: React.ReactNode;
  }) => <render.type {...(render.props as object)}>{children}</render.type>,
  TooltipPopup: () => null,
}));

import {
  FinderDictationButton,
  FinderDictationStatus,
  useFinderDictation,
} from "./FinderDictation";
import type { VoiceDictation } from "./studio/VoiceDictation";

let root: Root;
let container: HTMLDivElement;
let dictation: VoiceDictation;
let bridge: DesktopBridge;
let navigated = 0;
const ready = { supported: true, microphone: "granted" as const, reason: null };

function Finder({ open }: { open: boolean }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  dictation = useFinderDictation({ inputRef, onChange: setQuery, open, scope: "finder" });
  return (
    <div>
      <input
        aria-label="Search threads"
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      <FinderDictationButton dictation={dictation} label="threads" />
      <FinderDictationStatus dictation={dictation} />
      <button type="button" onClick={() => (navigated += 1)}>
        result
      </button>
    </div>
  );
}
const mount = (open = true) =>
  act(async () => {
    root.render(<Finder open={open} />);
  });
const flush = () =>
  act(async () => {
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
  });
async function speakOnePhrase() {
  const loud = new Float32Array(1024).fill(0.3);
  const quiet = new Float32Array(1024);
  await act(async () => {
    for (let index = 0; index < 20; index += 1) state.frame?.(loud);
    for (let index = 0; index < 60; index += 1) state.frame?.(quiet);
  });
  await flush();
}
const field = () => container.querySelector("input") as HTMLInputElement;
const micButton = () =>
  container.querySelector("button[data-finder-dictation]") as HTMLButtonElement | null;

beforeEach(() => {
  navigated = 0;
  state.close.mockReset();
  state.frame = null;
  state.openMicrophone.mockReset().mockImplementation(async (onFrame) => {
    state.frame = onFrame;
    return { sampleRate: 16_000, close: state.close };
  });
  bridge = {
    getClientPlatform: () => "darwin",
    getVoiceStatus: vi.fn(async () => ({ ...ready, setupBytes: 0 })),
    requestVoiceAccess: vi.fn(async () => ready),
    setVoiceCallActive: vi.fn(async () => undefined),
    transcribeVoice: vi.fn(async () => "the thread where we fixed iPhone notifications"),
    openMicrophoneSettings: vi.fn(),
  } as unknown as DesktopBridge;
  window.desktopBridge = bridge;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.desktopBridge;
});

describe("finder dictation", () => {
  it("writes the spoken words into the search field, editable, and never picks a result", async () => {
    await mount();
    expect(micButton()?.getAttribute("aria-label")).toBe("Search threads by voice");
    await act(async () => micButton()!.click());
    await flush();
    expect(dictation.phase).toBe("listening");
    expect(container.querySelector("[role=status]")?.textContent).toContain(
      "nothing opens until you pick a result",
    );
    await speakOnePhrase();
    expect(field().value).toBe("the thread where we fixed iPhone notifications");
    expect(navigated).toBe(0);
    // The transcript is plain text in the field: the person corrects it like typing.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(field(), "iPhone notifications last week");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field().value).toBe("iPhone notifications last week");
  });

  it("closing the finder turns the microphone off and drops what was not written", async () => {
    let finish: (text: string) => void = () => undefined;
    vi.mocked(bridge.transcribeVoice!).mockImplementation(
      () => new Promise<string>((resolve) => (finish = resolve)),
    );
    await mount();
    await act(async () => micButton()!.click());
    await flush();
    await speakOnePhrase();
    await mount(false);
    expect(state.close).toHaveBeenCalled();
    expect(bridge.setVoiceCallActive).toHaveBeenLastCalledWith({ active: false });
    expect(dictation.active).toBe(false);
    await act(async () => finish("late words"));
    await flush();
    expect(field().value).toBe("");
  });

  it("shows no microphone without the desktop speech bridge, and typing still works", async () => {
    delete window.desktopBridge;
    await mount();
    expect(micButton()).toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(field(), "badge");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(field().value).toBe("badge");
  });
});

describe("finder and composer share the microphone", () => {
  it("a composer starting dictation stops a live finder", async () => {
    const { stopOtherDictation } = await import("./studio/dictationShortcut");
    await mount();
    await act(async () => micButton()!.click());
    await flush();
    expect(dictation.active).toBe(true);
    await act(async () => stopOtherDictation({}));
    await flush();
    expect(state.close).toHaveBeenCalled();
    expect(dictation.active).toBe(false);
  });
});
