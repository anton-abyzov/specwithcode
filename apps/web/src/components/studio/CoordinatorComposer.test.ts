import { describe, expect, it, vi } from "vite-plus/test";

import { readAwayRequest } from "../../studio/awayRequest";
import { closeHandOffMachine, readHandOffMachineRequest } from "../handoff/HandOffMachineDialog";
import { submitCoordinatorDraft } from "./CoordinatorComposer";

const composerWith = (prompt: string) => {
  const setPrompt = vi.fn();
  // Like the real composer: one snapshot object until something changes.
  const snapshot = { prompt, promptRevision: 1, attachments: [], submitting: false };
  return {
    setPrompt,
    composer: {
      getSnapshot: () => snapshot,
      setPrompt,
      setSubmitting: vi.fn(),
    } as never,
  };
};

describe("submitCoordinatorDraft machine commands", () => {
  const submit = async (text: string) => {
    const onSend = vi.fn();
    const { composer, setPrompt } = composerWith(text);
    await submitCoordinatorDraft({
      composer,
      attached: {} as never,
      onAppCommand: null,
      onSend,
      onError: vi.fn(),
    });
    expect(onSend).not.toHaveBeenCalled();
    expect(setPrompt).toHaveBeenCalledWith("");
  };

  it("opens Hand off for every project on /away, even where app commands are not offered", async () => {
    closeHandOffMachine();
    await submit("/away");
    // No project in the request: the dialog's scope is every project on this machine.
    expect(readHandOffMachineRequest()).toEqual({ environmentId: null });
    expect(readAwayRequest()).toBeNull();
  });

  it("asks to bring work back on $back", async () => {
    closeHandOffMachine();
    await submit("$back");
    expect(readAwayRequest()).toBe("back");
    expect(readHandOffMachineRequest()).toBeNull();
  });
});

describe("submitCoordinatorDraft and another window's send", () => {
  it("does not send a copy another window already sent", async () => {
    const onSend = vi.fn();
    const onError = vi.fn();
    const prepare = vi.fn(async () => []);
    const { composer } = composerWith("Use M5");
    await submitCoordinatorDraft({
      composer,
      attached: { dismissProblem: vi.fn(), prepare, hold: vi.fn(), clearSent: vi.fn() } as never,
      onAppCommand: null,
      onSend,
      onError,
      sentElsewhere: async () => true,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(onError).toHaveBeenLastCalledWith(
      expect.stringContaining("already sent or changed in another window"),
    );
  });

  it("sends a draft that is still current", async () => {
    const onSend = vi.fn(async () => {});
    const { composer } = composerWith("Use M5");
    await submitCoordinatorDraft({
      composer: { ...(composer as object), clearSentPrompt: vi.fn() } as never,
      attached: {
        dismissProblem: vi.fn(),
        prepare: vi.fn(async () => []),
        hold: vi.fn(() => () => {}),
        clearSent: vi.fn(),
      } as never,
      onAppCommand: null,
      onSend,
      onError: vi.fn(),
      sentElsewhere: async () => false,
    });
    expect(onSend).toHaveBeenCalledWith("Use M5", undefined);
  });
});

describe("submitCoordinatorDraft when the box changes during the check", () => {
  it("does not send what was captured before the check", async () => {
    const onSend = vi.fn();
    let revision = 1;
    const composer = {
      getSnapshot: () => ({
        prompt: "Use M5",
        promptRevision: revision,
        attachments: [],
        submitting: false,
      }),
      setPrompt: vi.fn(),
      setSubmitting: vi.fn(),
    } as never;
    await submitCoordinatorDraft({
      composer,
      attached: { dismissProblem: vi.fn(), prepare: vi.fn(async () => []) } as never,
      onAppCommand: null,
      onSend,
      onError: vi.fn(),
      // A restore cleared the box (a new revision) while the host answered "kept".
      sentElsewhere: async () => {
        revision = 2;
        return false;
      },
    });
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe("submitCoordinatorDraft and a lost connection", () => {
  const submitFailing = async (error: unknown) => {
    const onError = vi.fn();
    const clearSentPrompt = vi.fn();
    const clearSent = vi.fn();
    const { composer } = composerWith("Deploy it");
    await submitCoordinatorDraft({
      composer: { ...(composer as object), clearSentPrompt } as never,
      attached: {
        dismissProblem: vi.fn(),
        prepare: vi.fn(async () => []),
        hold: vi.fn(() => () => {}),
        clearSent,
      } as never,
      onAppCommand: null,
      onSend: async () => {
        throw error;
      },
      onError,
    });
    // The draft and its files stay in the box.
    expect(clearSentPrompt).not.toHaveBeenCalled();
    expect(clearSent).not.toHaveBeenCalled();
    return String(onError.mock.lastCall?.[0]);
  };

  it("never prints a transport error's own words", async () => {
    for (const words of [
      "SocketReadError: An error occurred during Read",
      "RpcClientError: ping timeout",
    ]) {
      const shown = await submitFailing(new Error(words));
      expect(shown).not.toMatch(/SocketReadError|RpcClientError|ping timeout/);
      expect(shown).toBe(
        "The connection dropped while this was being sent, so it may not have gone through. Check before trying again.",
      );
    }
  });

  it("keeps what the host said", async () => {
    expect(await submitFailing(new Error("Choose a model for the coordinator."))).toBe(
      "Choose a model for the coordinator.",
    );
  });
});

// A send that was held goes out with nobody watching: only `skipped` showed nothing.
describe("submitCoordinatorDraft says how it ended", () => {
  const attached = () =>
    ({
      dismissProblem: vi.fn(),
      prepare: vi.fn(async () => []),
      hold: vi.fn(() => () => {}),
      clearSent: vi.fn(),
    }) as never;
  const end = (
    prompt: string,
    extra: Partial<Parameters<typeof submitCoordinatorDraft>[0]> = {},
    snapshot: object = {},
  ) => {
    const { composer } = composerWith(prompt);
    const base = (composer as { getSnapshot: () => object }).getSnapshot();
    return submitCoordinatorDraft({
      composer: {
        ...(composer as object),
        getSnapshot: () => ({ ...base, ...snapshot }),
        clearSentPrompt: vi.fn(),
      } as never,
      attached: attached(),
      onAppCommand: null,
      onSend: async () => {},
      onError: vi.fn(),
      ...extra,
    });
  };

  it("sent, handled, failed or skipped", async () => {
    expect(await end("Deploy it")).toBe("sent");
    closeHandOffMachine();
    expect(await end("/away")).toBe("handled");
    closeHandOffMachine();
    expect(
      await end("Deploy it", {
        onSend: async () => {
          throw new Error("Choose a model for the coordinator.");
        },
      }),
    ).toBe("failed");
    expect(await end("Deploy it", { sentElsewhere: async () => true })).toBe("failed");
    // Nothing to send, or a send already on its way: nothing was shown.
    expect(await end("   ")).toBe("skipped");
    expect(await end("Deploy it", {}, { submitting: true })).toBe("skipped");
  });
});
