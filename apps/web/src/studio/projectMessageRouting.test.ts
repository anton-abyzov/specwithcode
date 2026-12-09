import { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { describe, expect, it, vi } from "vite-plus/test";

import { useComposerDraftStore } from "../composerDraftStore";
import { type ProjectMessageRouting, sendProjectComposerDraft } from "./projectMessageRouting";

// Increment 1681: a project-routed message typed in a thread goes out once.
describe("sendProjectComposerDraft", () => {
  const environmentId = EnvironmentId.make("m5");
  let thread = 0;
  const setup = (text: string) => {
    const draftTarget = scopeThreadRef(environmentId, ThreadId.make(`routed-${++thread}`));
    useComposerDraftStore.getState().setPrompt(draftTarget, text);
    const promptRef = { current: text };
    const resetCursor = vi.fn<(rest: string) => void>();
    const sent: string[] = [];
    let answer: () => void = () => {};
    const send = vi.fn(
      (words: string) =>
        new Promise<void>((done) => {
          sent.push(words);
          answer = done;
        }),
    );
    const type = (next: string) => {
      promptRef.current = next;
      useComposerDraftStore.getState().setPrompt(draftTarget, next);
    };
    const press = () =>
      sendProjectComposerDraft({
        routing: { send } as unknown as ProjectMessageRouting,
        environmentId,
        draftTarget,
        promptRef,
        supportsAttachmentUploads: true,
        hasDirectAnnotation: false,
        resetCursor,
        reportError: vi.fn(),
      });
    const underWay = async (count = 1) => {
      // The first send also loads the draft store and the upload queue.
      await vi.waitFor(() => expect(send.mock.calls.length).toBeGreaterThanOrEqual(count), {
        timeout: 10_000,
      });
    };
    const box = () => useComposerDraftStore.getState().getComposerDraft(draftTarget)?.prompt ?? "";
    return { sent, press, type, underWay, box, promptRef, resetCursor, answer: () => answer() };
  };

  it("clears the sent text when a space was typed during a slow send", async () => {
    const { sent, press, type, underWay, box, promptRef, answer } = setup("Install it.");
    const first = press();
    await underWay();
    type("Install it. ");
    answer();
    await first;
    expect(promptRef.current).toBe("");
    expect(box()).toBe("");
    // The next press has nothing to send.
    await press();
    expect(sent).toEqual(["Install it."]);
  });

  it("keeps only what was typed after the sent text", async () => {
    const { sent, press, type, underWay, box, promptRef, resetCursor, answer } =
      setup("Install it.");
    const first = press();
    await underWay();
    type("Install it. Then test it.");
    answer();
    await first;
    expect(promptRef.current).toBe("Then test it.");
    expect(box()).toBe("Then test it.");
    // The caret goes after the kept text, not to the start of it.
    expect(resetCursor).toHaveBeenCalledWith("Then test it.");
    expect(sent).toEqual(["Install it."]);
  });

  it("leaves another draft alone and sends without the whitespace after the words", async () => {
    const { sent, press, type, underWay, box, answer } = setup("Install it.  \n");
    const first = press();
    await underWay();
    type("Something else");
    answer();
    await first;
    expect(box()).toBe("Something else");
    expect(sent).toEqual(["Install it."]);
  });
});
