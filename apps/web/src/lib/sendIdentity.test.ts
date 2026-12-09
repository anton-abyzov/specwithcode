import { describe, expect, it } from "vite-plus/test";

import {
  carriedKeys,
  createUnconfirmedSends,
  draftSendFingerprint,
  outgoingText,
  remainderAfterSent,
  sendIdentityFor,
} from "./sendIdentity";

describe("outgoing text", () => {
  it("drops whitespace after the message and nothing else", () => {
    expect(outgoingText("  Deploy it \n\n ")).toBe("  Deploy it");
    expect(outgoingText("line one\n  line two")).toBe("line one\n  line two");
  });

  it("gives one fingerprint to a draft and the same draft with a typed space", () => {
    expect(draftSendFingerprint({ text: "Deploy it" })).toBe(
      draftSendFingerprint({ text: "Deploy it " }),
    );
    expect(draftSendFingerprint({ text: "Deploy it" })).not.toBe(
      draftSendFingerprint({ text: "Deploy it now" }),
    );
    expect(draftSendFingerprint({ text: "Deploy it", attachmentIds: ["a"] })).not.toBe(
      draftSendFingerprint({ text: "Deploy it" }),
    );
  });
});

describe("what stays in the box after a confirmed send", () => {
  it("is nothing when only whitespace was typed during the send", () => {
    expect(remainderAfterSent("Deploy it", "Deploy it")).toBe("");
    expect(remainderAfterSent("Deploy it ", "Deploy it")).toBe("");
    expect(remainderAfterSent("Deploy it  \n", "Deploy it ")).toBe("");
  });

  it("is what was typed after the sent text", () => {
    expect(remainderAfterSent("Deploy it and then test", "Deploy it")).toBe("and then test");
    expect(remainderAfterSent("Deploy it\n\nSecond thought", "Deploy it")).toBe("Second thought");
  });

  it("leaves a box that holds another draft alone", () => {
    expect(remainderAfterSent("Do not deploy it", "Deploy it")).toBeNull();
    expect(remainderAfterSent("", "Deploy it")).toBeNull();
  });
});

describe("the ids of a send", () => {
  const setup = () => {
    const sends = createUnconfirmedSends<string>();
    let next = 0;
    const identity = (
      text: string,
      carried: ReadonlyArray<string> | null = [],
      key = "m5:thread-1",
    ) => sendIdentityFor({ sends, key, text, carried, allocate: () => `id-${++next}` });
    return { identity };
  };

  it("are new for every confirmed message, the same words included", () => {
    const { identity } = setup();
    const first = identity("continue");
    first.settle("confirmed");
    const second = identity("continue");
    expect(first.ids).toBe("id-1");
    expect(second.ids).toBe("id-2");
    expect(second.reused).toBe(false);
  });

  it("stay the same when a send that got no answer is pressed again", () => {
    const { identity } = setup();
    const first = identity("Deploy it");
    first.settle("unconfirmed");
    const again = identity("Deploy it");
    expect(again.ids).toBe(first.ids);
    expect(again.reused).toBe(true);
    // Still no answer: a third press is the same message too.
    again.settle("unconfirmed");
    expect(identity("Deploy it").ids).toBe(first.ids);
  });

  it("stay the same when a space was typed before sending again", () => {
    const { identity } = setup();
    const first = identity("Deploy it");
    first.settle("unconfirmed");
    expect(identity("Deploy it ").ids).toBe(first.ids);
  });

  it("are new once the message was edited, and the old ones are forgotten", () => {
    const { identity } = setup();
    const first = identity("Deploy it");
    first.settle("unconfirmed");
    expect(identity("Deploy it tomorrow").ids).toBe("id-2");
    // Edited back: the first ids are gone, so the host is never given old ids for new words.
    expect(identity("Deploy it").ids).toBe("id-3");
  });

  it("are new after the host refused the send", () => {
    const { identity } = setup();
    const first = identity("Deploy it");
    first.settle("unconfirmed");
    const again = identity("Deploy it");
    again.settle("refused");
    expect(identity("Deploy it").ids).toBe("id-2");
  });

  it("stay the same for an unanswered message sent again with the same files", () => {
    const { identity } = setup();
    const files = carriedKeys([{ id: "image-1" }, { id: "file-1" }]);
    const first = identity("See the file", files);
    first.settle("unconfirmed");
    // The restored draft holds the same attachments, and a space was typed.
    const again = identity("See the file ", carriedKeys([{ id: "image-1" }, { id: "file-1" }]));
    expect(again.ids).toBe(first.ids);
    expect(again.reused).toBe(true);
  });

  it("are new when a file was added, removed or replaced before sending again", () => {
    for (const next of [
      [{ id: "image-1" }, { id: "file-2" }],
      [{ id: "image-1" }],
      [{ id: "image-2" }],
      [],
    ]) {
      const { identity } = setup();
      const first = identity("See the file", carriedKeys([{ id: "image-1" }]));
      first.settle("unconfirmed");
      const again = identity("See the file", carriedKeys(next));
      expect(again.reused, JSON.stringify(next)).toBe(
        next.length === 1 && next[0]!.id === "image-1",
      );
    }
  });

  it("stay the same with the same context cards and are new when a card changed", () => {
    const { identity } = setup();
    const card = { kind: "review", path: "src/a.ts", line: 4, text: "Rename this" };
    const first = identity("Fix these", carriedKeys([card]));
    first.settle("unconfirmed");
    expect(identity("Fix these", carriedKeys([{ ...card }])).ids).toBe(first.ids);
    // A card edited under the same id is another message.
    const withId = { id: "card-1", ...card };
    const second = identity("Fix those", carriedKeys([withId]));
    second.settle("unconfirmed");
    expect(identity("Fix those", carriedKeys([{ ...withId, text: "Rename that" }])).reused).toBe(
      false,
    );
  });

  it("are always new when what the message carries cannot be identified", () => {
    const { identity } = setup();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(carriedKeys([loop])).toBeNull();
    expect(carriedKeys([undefined])).toBeNull();
    const first = identity("See this", null);
    first.settle("unconfirmed");
    expect(identity("See this", null).ids).toBe("id-2");
  });

  it("belong to one thread", () => {
    const { identity } = setup();
    identity("Deploy it").settle("unconfirmed");
    expect(identity("Deploy it", [], "m5:thread-2").ids).toBe("id-2");
  });

  it("keeps a bounded number of unanswered sends", () => {
    const sends = createUnconfirmedSends<number>(2);
    sends.remember("a", "f", 1);
    sends.remember("b", "f", 2);
    sends.remember("c", "f", 3);
    expect(sends.reuse("a", "f")).toBeNull();
    expect(sends.reuse("c", "f")).toBe(3);
  });
});
