import {
  ComposerDraftPutInput as DraftPutSchema,
  ComposerDraftRecord as DraftRecordSchema,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import type {
  ComposerDraftKey,
  ComposerDraftPutInput,
  ComposerDraftRecord,
} from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createDurableDraftSync,
  type DurableDraftEdit,
  type DurableDraftJournalEntry,
  type DurableDraftSnapshot,
  type DurableDraftTransport,
} from "./durableComposerDrafts";

const snapshotSource = {
  kind: "snap-shot" as const,
  capturedAt: "2026-10-27T00:42:15.142Z",
  appName: "Persi",
  windowTitle: "Settings",
  accessibleText: "Snapshot settings",
  accessibility: {
    format: "element-tree" as const,
    coordinateSpace: "captured-image" as const,
    imageSize: { width: 4096, height: 2420 },
    truncated: false,
    root: {
      role: "button",
      name: "Done",
      bounds: { x: 2456, y: 1500, width: 118, height: 64 },
      children: [],
    },
  },
};

const KEY = "thread:t1" as ComposerDraftKey;
const TARGET = { environmentId: "env", key: KEY };

const image = (id: string, bytes = [1, 2, 3]) => ({
  id,
  type: "image" as const,
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: bytes.length,
  file: new Blob([Uint8Array.from(bytes)], { type: "image/png" }),
});

/** An in-memory host that behaves like the server's draft files. */
function makeHost() {
  const drafts = new Map<string, ComposerDraftRecord>();
  const puts: ComposerDraftPutInput[] = [];
  let failNext = false;
  return {
    drafts,
    puts,
    failNext: () => {
      failNext = true;
    },
    transport: {
      put: async (_environmentId: string, input: ComposerDraftPutInput) => {
        if (failNext) {
          failNext = false;
          throw new Error("offline");
        }
        input = Schema.decodeSync(DraftPutSchema)(input);
        puts.push(input);
        const previous = drafts.get(input.key);
        if (!input.prompt.trim() && input.attachments.length === 0) {
          drafts.delete(input.key);
          return { revision: 0, missingAttachmentIds: [] };
        }
        const missing: string[] = [];
        const attachments = input.attachments.flatMap((attachment) => {
          const data =
            attachment.dataBase64 ??
            previous?.attachments.find((stored) => stored.id === attachment.id)?.dataBase64;
          if (data === undefined) {
            missing.push(attachment.id);
            return [];
          }
          return [{ ...attachment, dataBase64: data }];
        });
        const revision = (previous?.revision ?? 0) + 1;
        drafts.set(input.key, {
          key: input.key,
          prompt: input.prompt,
          attachments,
          editedAt: input.editedAt,
          revision,
        });
        return { revision, missingAttachmentIds: missing };
      },
      get: async (_environmentId: string, key: ComposerDraftKey) => {
        const draft = drafts.get(key);
        return draft ? Schema.decodeSync(DraftRecordSchema)(draft) : null;
      },
      /** Like the host with `metadataOnly`: no attachment bytes. */
      peek: async (_environmentId: string, key: ComposerDraftKey) => {
        const draft = drafts.get(key);
        return draft
          ? Schema.decodeSync(DraftRecordSchema)({
              ...draft,
              attachments: draft.attachments.map((attachment) => ({
                ...attachment,
                dataBase64: "",
              })),
            })
          : null;
      },
    } as { -readonly [K in keyof DurableDraftTransport]: DurableDraftTransport[K] },
  };
}

function makeSync(host: ReturnType<typeof makeHost>, log = new Map<string, DurableDraftEdit>()) {
  let clock = 1_000;
  const sync = createDurableDraftSync({
    transport: host.transport,
    edits: { read: (key) => log.get(key), write: (key, edit) => void log.set(key, edit) },
    debounceMs: 300,
    now: () => (clock += 10),
  });
  return { sync, log };
}

const text = (prompt: string, attachments: DurableDraftSnapshot["attachments"] = []) =>
  ({ prompt, attachments }) satisfies DurableDraftSnapshot;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("durable composer drafts", () => {
  it("restores complete snapshot context from the local journal before the host is available", async () => {
    const entries = new Map<string, DurableDraftJournalEntry>();
    const journal = {
      write: async (entry: DurableDraftJournalEntry) => {
        entries.set(entry.key, structuredClone(entry));
      },
      read: async (key: ComposerDraftKey) => entries.get(key),
      remove: async (key: ComposerDraftKey) => {
        entries.delete(key);
      },
    };
    const host = makeHost();
    const edits = { read: () => undefined, write: () => undefined };
    const before = createDurableDraftSync({ transport: host.transport, edits, journal });
    before.schedule(
      TARGET,
      text("Unsent user words", [{ ...image("shot"), source: snapshotSource }]),
    );
    await before.journalSettled();
    let restored: DurableDraftSnapshot | undefined;
    const after = createDurableDraftSync({ transport: host.transport, edits, journal });
    await after.restoreLocal({
      target: TARGET,
      local: () => text(""),
      apply: (snapshot) => {
        restored = snapshot;
      },
    });
    expect(restored?.prompt).toBe("Unsent user words");
    expect(restored?.attachments[0]?.source).toEqual(snapshotSource);
    expect([...new Uint8Array(await restored!.attachments[0]!.file.arrayBuffer())]).toEqual([
      1, 2, 3,
    ]);
    expect(host.puts).toHaveLength(0);
  });

  it("reuses the journal preview and host bytes for a synced image after restart", async () => {
    const host = makeHost();
    const entries = new Map<string, DurableDraftJournalEntry>();
    const edits = new Map<string, DurableDraftEdit>();
    const openWindow = () =>
      createDurableDraftSync({
        transport: host.transport,
        edits: { read: (key) => edits.get(key), write: (key, edit) => void edits.set(key, edit) },
        journal: {
          read: async (key) => entries.get(key),
          write: async (entry) => void entries.set(entry.key, structuredClone(entry)),
          remove: async (key) => void entries.delete(key),
        },
      });
    const before = openWindow();
    before.schedule(TARGET, text("Saved", [image("shot")]));
    await before.flush();
    await before.journalSettled();
    expect(entries.get(KEY)?.synced).toBe(true);
    const after = openWindow();
    const get = vi.spyOn(host.transport, "get");
    const peek = vi.spyOn(host.transport, "peek");
    let current: DurableDraftSnapshot = text("");
    const apply = vi.fn((snapshot: DurableDraftSnapshot) => {
      current = snapshot;
    });
    const input = { target: TARGET, local: () => current, apply };
    await after.restoreLocal(input);
    await after.restore(input);
    expect(get).not.toHaveBeenCalled();
    expect(peek).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledOnce();
    after.schedule(TARGET, text("New words", current.attachments));
    await after.flush();
    expect(host.puts).toHaveLength(2);
    expect(host.puts[1]!.attachments[0]!.dataBase64).toBeUndefined();
    expect(host.drafts.get(KEY)?.attachments[0]?.dataBase64).toBe("AQID");
  });

  it("persists metadata-only changes and restores snapshot context with the original bytes", async () => {
    const host = makeHost();
    const { sync, log } = makeSync(host);
    const attachment = image("shot", [9, 8, 7]);
    sync.schedule(TARGET, text("User words", [attachment]));
    await sync.flush();
    sync.schedule(TARGET, text("User words", [{ ...attachment, source: snapshotSource }]));
    await sync.flush();
    expect(host.puts).toHaveLength(2);
    expect(host.puts[1]!.attachments[0]!.dataBase64).toBeUndefined();
    expect(host.drafts.get(KEY)?.attachments[0]?.source).toEqual(snapshotSource);
    let restored: DurableDraftSnapshot | undefined;
    await makeSync(host, log).sync.restore({
      target: TARGET,
      local: () => text(""),
      apply: (snapshot) => {
        restored = snapshot;
      },
    });
    expect(restored?.prompt).toBe("User words");
    expect(restored?.attachments[0]?.source).toEqual(snapshotSource);
    expect([...new Uint8Array(await restored!.attachments[0]!.file.arrayBuffer())]).toEqual([
      9, 8, 7,
    ]);
  });

  it("saves after the debounce and sends attachment bytes only once", async () => {
    const host = makeHost();
    const { sync } = makeSync(host);
    sync.schedule(TARGET, text("h", [image("a")]));
    sync.schedule(TARGET, text("he", [image("a")]));
    expect(host.puts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(300);
    expect(host.puts).toHaveLength(1);
    expect(host.puts[0]!.attachments[0]!.dataBase64).toBe(btoa("\u0001\u0002\u0003"));

    sync.schedule(TARGET, text("hello", [image("a")]));
    await sync.flush();
    expect(host.puts).toHaveLength(2);
    expect(host.puts[1]!.attachments[0]!.dataBase64).toBeUndefined();
    expect(host.drafts.get(KEY)?.prompt).toBe("hello");
  });

  it.each([false, true])(
    "keeps an image removed during a save removed (lost acknowledgement: %s)",
    async (lostAck) => {
      const host = makeHost();
      const { sync } = makeSync(host);
      sync.schedule(TARGET, text(""));
      await sync.flush();
      const put = host.transport.put;
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      host.transport.put = async (environmentId, input) => {
        const result = await put(environmentId, input);
        if (input.attachments.length > 0) {
          await pending;
          if (lostAck) throw new Error("lost reply");
        }
        return result;
      };
      sync.schedule(TARGET, text("", [image("removed")]));
      await vi.advanceTimersByTimeAsync(300);
      expect(host.drafts.get(KEY)?.attachments).toHaveLength(1);
      sync.schedule(TARGET, text(""));
      const saved = sync.flush();
      const apply = vi.fn();
      await sync.restore({ target: TARGET, local: () => text(""), apply });
      release();
      await saved;
      await vi.advanceTimersByTimeAsync(2000);
      await sync.flush();
      expect(apply).not.toHaveBeenCalled();
      expect(host.drafts.has(KEY)).toBe(false);
      expect(host.puts.map((put) => put.attachments.length)).toEqual([0, 1, 0]);
    },
  );

  it("reopens an unchanged image from metadata without downloading or uploading it again", async () => {
    const host = makeHost();
    const { sync } = makeSync(host);
    const saved = text("image", [image("one")]);
    sync.schedule(TARGET, saved);
    await sync.flush();
    const get = vi.spyOn(host.transport, "get");
    const apply = vi.fn();
    const input = { target: TARGET, local: () => saved, apply };
    expect(await sync.restore(input)).toBe("kept");
    expect(get).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
    expect(host.puts).toHaveLength(1);
    host.drafts.delete(KEY);
    expect(await sync.restore(input)).toBe("none");
    expect(apply).toHaveBeenCalledWith(text(""));
  });

  it("flush saves at once, and a failed save is retried", async () => {
    const host = makeHost();
    const { sync } = makeSync(host);
    host.failNext();
    sync.schedule(TARGET, text("draft"));
    await sync.flush();
    expect(host.drafts.has(KEY)).toBe(false);
    await sync.flush();
    expect(host.drafts.get(KEY)?.prompt).toBe("draft");
  });

  it("keeps the host copy until a send releases its hold", async () => {
    const host = makeHost();
    const { sync } = makeSync(host);
    sync.schedule(TARGET, text("ship it"));
    await sync.flush();

    const release = sync.hold(KEY);
    sync.schedule(TARGET, text(""));
    await sync.flush();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(host.drafts.get(KEY)?.prompt).toBe("ship it");

    release();
    await sync.flush();
    expect(host.drafts.has(KEY)).toBe(false);
  });

  it("a failed send restores the composer and the host keeps the text", async () => {
    const host = makeHost();
    const { sync } = makeSync(host);
    sync.schedule(TARGET, text("retry me"));
    await sync.flush();
    const release = sync.hold(KEY);
    sync.schedule(TARGET, text(""));
    sync.schedule(TARGET, text("retry me"));
    release();
    await sync.flush();
    expect(host.drafts.get(KEY)?.prompt).toBe("retry me");
  });

  it("restores text and images into an empty composer after a crash", async () => {
    const host = makeHost();
    const log = new Map<string, DurableDraftEdit>();
    const before = makeSync(host, log).sync;
    before.schedule(TARGET, text("typed before the crash", [image("shot", [9, 8, 7])]));
    await before.flush();

    // A new window: the composer lost everything, the edit log may be stale.
    const after = makeSync(host, log).sync;
    let applied: DurableDraftSnapshot | null = null;
    const result = await after.restore({
      target: TARGET,
      local: () => text(""),
      apply: (snapshot) => {
        applied = snapshot;
      },
    });
    expect(result).toBe("restored");
    expect(applied!.prompt).toBe("typed before the crash");
    const bytes = new Uint8Array(await applied!.attachments[0]!.file.arrayBuffer());
    expect([...bytes]).toEqual([9, 8, 7]);
  });

  it("restores into an empty composer even when the last local edit never reached the host", async () => {
    const host = makeHost();
    const log = new Map<string, DurableDraftEdit>();
    const before = makeSync(host, log).sync;
    before.schedule(TARGET, text("saved part"));
    await before.flush();
    // Killed between this edit and its save.
    before.schedule(TARGET, text("saved part and more"));

    const after = makeSync(host, log).sync;
    const apply = vi.fn();
    await after.restore({ target: TARGET, local: () => text(""), apply });
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ prompt: "saved part" }));
  });

  it("keeps a composer that was emptied on purpose after the host saved", async () => {
    const host = makeHost();
    const log = new Map<string, DurableDraftEdit>();
    host.drafts.set(KEY, { key: KEY, prompt: "old", attachments: [], editedAt: 5, revision: 1 });
    log.set(KEY, { at: 50, empty: true });
    const { sync } = makeSync(host, log);
    const apply = vi.fn();
    expect(await sync.restore({ target: TARGET, local: () => text(""), apply })).toBe("kept");
    expect(apply).not.toHaveBeenCalled();
    await sync.flush();
    expect(host.drafts.has(KEY)).toBe(false);
  });

  it("the newer side wins between this window and another one", async () => {
    const host = makeHost();
    const log = new Map<string, DurableDraftEdit>();
    host.drafts.set(KEY, {
      key: KEY,
      prompt: "from web",
      attachments: [],
      editedAt: 500,
      revision: 3,
    });
    log.set(KEY, { at: 100, empty: false });
    const { sync } = makeSync(host, log);
    const apply = vi.fn();
    expect(await sync.restore({ target: TARGET, local: () => text("older mac text"), apply })).toBe(
      "restored",
    );
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ prompt: "from web" }));

    log.set(KEY, { at: 900, empty: false });
    const newer = vi.fn();
    expect(
      await sync.restore({ target: TARGET, local: () => text("newer mac text"), apply: newer }),
    ).toBe("kept");
    expect(newer).not.toHaveBeenCalled();
    await sync.flush();
    expect(host.drafts.get(KEY)?.prompt).toBe("newer mac text");
  });

  it("does not save a restored copy straight back", async () => {
    const host = makeHost();
    host.drafts.set(KEY, { key: KEY, prompt: "host", attachments: [], editedAt: 5, revision: 1 });
    const { sync } = makeSync(host);
    await sync.restore({
      target: TARGET,
      local: () => text(""),
      apply: (snapshot) => sync.schedule(TARGET, snapshot),
    });
    await sync.flush();
    expect(host.puts).toHaveLength(0);
  });

  it("resends bytes the host no longer holds", async () => {
    const host = makeHost();
    const { sync } = makeSync(host);
    sync.schedule(TARGET, text("x", [image("a")]));
    await sync.flush();
    host.drafts.set(KEY, { ...host.drafts.get(KEY)!, attachments: [] });
    sync.schedule(TARGET, text("xy", [image("a")]));
    await sync.flush();
    expect(host.puts.at(-1)!.attachments[0]!.dataBase64).toBeDefined();
    expect(host.drafts.get(KEY)?.attachments.map((attachment) => attachment.id)).toEqual(["a"]);
  });

  describe("a draft open in two windows on the same host", () => {
    /** One window: its own sync, edit log and composer contents. */
    function makeWindow(host: ReturnType<typeof makeHost>) {
      const { sync } = makeSync(host);
      let composer: DurableDraftSnapshot = text("");
      const input = {
        target: TARGET,
        local: () => composer,
        apply: (snapshot: DurableDraftSnapshot) => {
          composer = snapshot;
        },
      };
      return {
        sync,
        input,
        composer: () => composer,
        type: async (snapshot: DurableDraftSnapshot) => {
          composer = snapshot;
          sync.schedule(TARGET, snapshot);
          await sync.flush();
        },
        /** A confirmed send: hold, clear, release (what ChatView and the coordinator do). */
        send: async () => {
          const release = sync.hold(KEY);
          composer = text("");
          sync.schedule(TARGET, composer);
          release();
          await sync.flush();
        },
      };
    }
    const shots = () => [image("one", [1]), image("two", [2]), image("three", [3])];

    it("a send in one window clears the copy another window shows, images included", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5", shots()));
      expect(await m5.sync.restore(m5.input)).toBe("restored");
      expect(m5.composer().attachments).toHaveLength(3);

      await m4.send();
      expect(host.drafts.has(KEY)).toBe(false);

      expect(await m5.sync.refresh(m5.input)).toBe("cleared");
      expect(m5.composer()).toEqual(text(""));
      await m5.sync.flush();
      expect(host.drafts.has(KEY)).toBe(false);
    });

    it("a stale copy is not sent a second time", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5", shots()));
      await m5.sync.restore(m5.input);
      await m4.send();
      const putsBefore = host.puts.length;

      expect(await m5.sync.sentElsewhere(m5.input)).toBe(true);
      expect(m5.composer()).toEqual(text(""));
      await m5.sync.flush();
      // The stale copy never went back to the host either.
      expect(host.puts).toHaveLength(putsBefore);
      expect(host.drafts.has(KEY)).toBe(false);
    });

    it("a draft typed here and sent from the other window clears here too", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m5.type(text("typed on the M5", shots()));
      await m4.sync.restore(m4.input);
      await m4.send();

      expect(await m5.sync.refresh(m5.input)).toBe("cleared");
      expect(m5.composer()).toEqual(text(""));
    });

    it("reopening the composer without a reload follows the host", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5"));
      await m5.sync.restore(m5.input);
      await m4.send();
      expect(await m5.sync.restore(m5.input)).toBe("none");
      expect(m5.composer()).toEqual(text(""));
    });

    it("takes a newer copy another window saved", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("first"));
      await m5.sync.restore(m5.input);
      await m4.type(text("first, then more"));
      expect(await m5.sync.refresh(m5.input)).toBe("replaced");
      expect(m5.composer().prompt).toBe("first, then more");
    });

    it("keeps an edit made here, and a still-current draft sends", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("shared"));
      await m5.sync.restore(m5.input);
      expect(await m5.sync.sentElsewhere(m5.input)).toBe(false);
      expect(m5.composer().prompt).toBe("shared");

      await m4.send();
      // An unsaved edit here is the user's: it is not wiped.
      m5.input.apply(text("shared, edited on the M5"));
      m5.sync.schedule(TARGET, m5.composer());
      expect(await m5.sync.refresh(m5.input)).toBe("kept");
      expect(m5.composer().prompt).toBe("shared, edited on the M5");
    });

    it("a check an edit overtook never clears that edit, even once it is saved", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5"));
      await m5.sync.restore(m5.input);
      await m4.send();
      // The host answers slowly; meanwhile the user types here and it saves.
      let answer!: (value: null) => void;
      host.transport.peek = () => new Promise((resolve) => (answer = resolve));
      const checking = m5.sync.refresh(m5.input);
      await m5.type(text("my own new text", [image("mine", [4])]));
      expect(host.drafts.get(KEY)?.prompt).toBe("my own new text");
      answer(null);
      expect(await checking).toBe("kept");
      expect(m5.composer().prompt).toBe("my own new text");
      expect(host.drafts.get(KEY)?.attachments.map((attachment) => attachment.id)).toEqual([
        "mine",
      ]);
    });

    it("a draft typed here, then sent from another window, is not sent here again", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      // Typed and saved here; no focus check ran since.
      await m5.type(text("typed on the M5", shots()));
      await m4.sync.restore(m4.input);
      await m4.send();
      expect(await m5.sync.sentElsewhere(m5.input)).toBe(true);
      expect(m5.composer()).toEqual(text(""));
    });

    it("checks without downloading attachment bytes unless the draft changed", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("with shots", shots()));
      await m5.sync.restore(m5.input);
      const get = vi.spyOn(host.transport, "get");
      expect(await m5.sync.refresh(m5.input)).toBe("kept");
      expect(await m5.sync.sentElsewhere(m5.input)).toBe(false);
      expect(get).not.toHaveBeenCalled();

      await m4.type(text("with shots, edited", shots()));
      expect(await m5.sync.refresh(m5.input)).toBe("replaced");
      expect(get).toHaveBeenCalledTimes(1);
      const bytes = new Uint8Array(await m5.composer().attachments[2]!.file.arrayBuffer());
      expect([...bytes]).toEqual([3]);
    });

    it("works against a host that sends the bytes anyway (older hosts)", async () => {
      const host = makeHost();
      delete (host.transport as { peek?: unknown }).peek;
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("old host", shots()));
      await m5.sync.restore(m5.input);
      await m4.send();
      expect(await m5.sync.sentElsewhere(m5.input)).toBe(true);
      expect(m5.composer()).toEqual(text(""));
    });

    it("a restore an edit overtook never clears that edit, even once it is saved", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5"));
      await m5.sync.restore(m5.input);
      await m4.send();
      let answer!: (value: null) => void;
      host.transport.get = () => new Promise((resolve) => (answer = resolve));
      const restoring = m5.sync.restore(m5.input);
      await m5.type(text("typed during the restore", [image("mine", [4])]));
      answer(null);
      await restoring;
      expect(m5.composer().prompt).toBe("typed during the restore");
      expect(host.drafts.get(KEY)?.prompt).toBe("typed during the restore");
    });

    it("a failed read of the bytes never clears the composer", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("first", shots()));
      await m5.sync.restore(m5.input);
      await m4.type(text("first, changed", shots()));
      host.transport.get = async () => {
        throw new Error("No read access to this machine's drafts.");
      };
      await expect(m5.sync.refresh(m5.input)).rejects.toThrow("No read access");
      expect(m5.composer().prompt).toBe("first");
      expect(m5.composer().attachments).toHaveLength(3);
    });

    it("a file too large for the host keeps the composer out of the host's hands", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("text only"));
      await m5.sync.restore(m5.input);
      const big = {
        ...image("big"),
        sizeBytes: 26 * 1024 * 1024,
        file: new Blob([new Uint8Array(26 * 1024 * 1024)]),
      };
      await m5.type(text("text only", [big]));
      await m4.send();
      expect(await m5.sync.refresh(m5.input)).toBe("kept");
      expect(m5.composer().attachments.map((attachment) => attachment.id)).toEqual(["big"]);
    });

    it("a check that ends after the composer closed changes nothing, so the guard still holds", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5", shots()));
      await m5.sync.restore(m5.input);
      await m4.send();
      // Focus starts a check; the user leaves the composer before the host answers.
      let open = true;
      let answer!: (value: null) => void;
      const realPeek = host.transport.peek!;
      host.transport.peek = () => new Promise((resolve) => (answer = resolve));
      const closing = { ...m5.input, apply: () => {}, active: () => open };
      const checking = m5.sync.refresh(closing);
      open = false;
      answer(null);
      expect(await checking).toBe("kept");
      // Back on the composer: the stale copy is still caught before it is sent.
      host.transport.peek = realPeek;
      expect(m5.composer().attachments).toHaveLength(3);
      expect(await m5.sync.sentElsewhere(m5.input)).toBe(true);
      expect(m5.composer()).toEqual(text(""));
    });

    it("a send right after returning does not trust the closed composer's pending check", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("Use M5", shots()));
      await m5.sync.restore(m5.input);
      await m4.send();
      let open = true;
      const answers: Array<(value: null) => void> = [];
      host.transport.peek = () => new Promise((resolve) => answers.push(resolve));
      const closing = { ...m5.input, apply: () => {}, active: () => open };
      void m5.sync.refresh(closing);
      open = false;
      // Back, and Send at once: the old check has not answered yet.
      const sending = m5.sync.sentElsewhere(m5.input);
      answers[0]!(null);
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      answers[1]!(null);
      expect(await sending).toBe(true);
      expect(m5.composer()).toEqual(text(""));
    });

    it("a stalled check never holds a send for long", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("shared"));
      await m5.sync.restore(m5.input);
      host.transport.peek = () => new Promise(() => {});
      const closing = { ...m5.input, apply: () => {}, active: () => false };
      void m5.sync.refresh(closing);
      const sending = m5.sync.sentElsewhere(m5.input);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await sending).toBe(false);
      expect(m5.composer().prompt).toBe("shared");
    });

    it("an unreachable host does not stop a send", async () => {
      const host = makeHost();
      const m4 = makeWindow(host);
      const m5 = makeWindow(host);
      await m4.type(text("shared"));
      await m5.sync.restore(m5.input);
      host.transport.peek = async () => {
        throw new Error("offline");
      };
      expect(await m5.sync.sentElsewhere(m5.input)).toBe(false);
      expect(m5.composer().prompt).toBe("shared");
    });
  });
});
