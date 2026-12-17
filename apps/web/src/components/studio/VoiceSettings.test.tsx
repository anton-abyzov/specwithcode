import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { it, expect, vi, afterEach } from "vite-plus/test";
import { VoiceSettings } from "./VoiceSettings";

const { saved, save } = vi.hoisted(() => ({
  saved: {
    provider: "elevenlabs",
    elevenLabsVoiceId: "",
    elevenLabsApiKey: "saved",
    localVoiceId: "",
    rate: 1,
  },
  save: vi.fn(async () => ({ _tag: "Success", value: { voice: { provider: "elevenlabs" } } })),
}));
vi.mock("../../hooks/useSettings", () => ({ usePrimarySettings: () => saved }));
vi.mock("../../state/server", () => ({ primaryServerConfigAtom: {}, serverEnvironment: {} }));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironmentId: () => "here" }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => save }));
vi.mock("../ui/dialog", () => ({
  Dialog: "div",
  DialogTitle: "h2",
  DialogPopup: "section",
  DialogDescription: "p",
}));
vi.mock("../ui/button", () => ({ Button: "button" }));
vi.mock("./shell/Tip", () => ({ Tip: "span" }));
vi.mock("../../studio/voiceCallSupport", () => ({
  canHostVoiceCall: () => true,
  isLinuxVoiceHost: () => false,
  voiceHostName: () => "this Mac",
}));
vi.mock("../../studio/voiceCallAudio", () => ({ playCallAudio: vi.fn() }));
let tree: ReactTestRenderer;
afterEach(() => {
  act(() => tree.unmount());
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it.each(["", "my-existing-voice"])(
  "offers a named default while preserving a saved voice (%s)",
  async (id) => {
    saved.elevenLabsVoiceId = id;
    const synthesizeVoice = vi.fn();
    vi.stubGlobal("window", { desktopBridge: { synthesizeVoice } });
    await act(async () => {
      tree = create(<VoiceSettings controlledOpen onControlledOpenChange={vi.fn()} />);
    });
    const picker = tree.root.findByProps({ "aria-label": "Reply voice" });
    expect(picker.props.value).toBe(id ? "custom" : "OZ0L6eISlOejga3XjDFt");
    expect(tree.root.findAllByProps({ "aria-label": "ElevenLabs voice ID" })).toHaveLength(
      id ? 1 : 0,
    );
    expect(save).not.toHaveBeenCalled();
    await act(async () =>
      tree.root
        .findAllByType("button")
        .find((b) => b.children.includes("Save voice"))!
        .props.onClick(),
    );
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        input: {
          patch: {
            voice: expect.objectContaining({ elevenLabsVoiceId: id || "OZ0L6eISlOejga3XjDFt" }),
          },
        },
      }),
    );
    expect(synthesizeVoice).not.toHaveBeenCalled();
  },
);

it("keeps a personal voice draft but never pre-fills Custom with a preset ID", async () => {
  saved.elevenLabsVoiceId = "OZ0L6eISlOejga3XjDFt";
  vi.stubGlobal("window", { desktopBridge: { synthesizeVoice: vi.fn() } });
  await act(async () => {
    tree = create(<VoiceSettings controlledOpen onControlledOpenChange={vi.fn()} />);
  });
  const choose = (value: string) =>
    act(() =>
      tree.root.findByProps({ "aria-label": "Reply voice" }).props.onChange({ target: { value } }),
    );
  const field = () => tree.root.findByProps({ "aria-label": "ElevenLabs voice ID" });
  choose("custom");
  expect(field().props.value).toBe("");
  act(() => field().props.onChange({ target: { value: "custom-draft" } }));
  choose("gOupLcAkjEnguROwi4oS");
  choose("custom");
  expect(field().props.value).toBe("custom-draft");
  expect(save).not.toHaveBeenCalled();
});
