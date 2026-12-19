import { describe, expect, it } from "vite-plus/test";

import {
  bannerHtml,
  displayName,
  parseWindowAction,
  promptHtml,
  promptSize,
  SCREEN_SHARE_CONTROL_PROMPT_SIZE,
  SCREEN_SHARE_PROMPT_SIZE,
  viewerHtml,
} from "./screenShareWindows.logic.ts";

const SID = "0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9";
const ask = {
  sid: SID,
  label: "Work laptop",
  shortId: "7F3A",
  stage: "ask" as const,
  expiresAt: 1_795_000_060_000,
};

describe("the prompt page", () => {
  it("names the device and its ID and offers Deny, Allow once and Always allow", () => {
    const html = promptHtml(ask);
    expect(html).toContain("Work laptop (ID 7F3A) wants to view this Mac's screen");
    for (const id of ["deny", "once", "always"]) expect(html).toContain(`id="${id}"`);
    expect(html).toContain("Touch ID or your password");
    expect(html).not.toContain('id="code"');
    expect(html).toContain(`data-sid="${SID}"`);
    expect(html).toContain('data-expires="1795000060000"');
  });

  it("shows the code on first use, and after allowing only the code and Cancel", () => {
    const first = promptHtml({ ...ask, code: "482913" });
    expect(first).toContain(">482 913<");
    expect(first).toContain('id="once"');
    const typing = promptHtml({ ...ask, code: "482913", stage: "code" });
    expect(typing).toContain(">482 913<");
    expect(typing).toContain("Type this code on that device");
    expect(typing).not.toContain('id="once"');
    expect(typing).not.toContain('id="always"');
    expect(typing).toContain('id="deny"');
  });

  it("shows a name the device gives itself now only as a second line", () => {
    const html = promptHtml({ ...ask, claimedLabel: "Anton's MacBook Pro" });
    expect(html).toContain('<h1 id="title">Work laptop (ID 7F3A)');
    expect(html).toContain('It now calls itself "Anton&#39;s MacBook Pro"');
  });

  it("escapes a name that carries markup, and runs no script of its own", () => {
    const html = promptHtml({
      ...ask,
      label: `<img src=x onerror=alert(1)>"'\``,
      shortId: `"><script>`,
      claimedLabel: "</p><script>alert(2)</script>",
    });
    expect(html).not.toMatch(/<img|<script|onerror=alert\(1\)>/);
    expect(html).toContain("&#60;img src=x onerror=alert(1)&#62;");
    expect(html).toContain("default-src 'none'");
    expect(promptHtml(ask)).not.toContain("<script");
  });

  it("keeps a name to one short line with nothing that reorders text", () => {
    expect(displayName("Work\nlaptop‮  evil")).toBe("Work laptop evil");
    expect(displayName("x".repeat(200))).toHaveLength(60);
    expect(displayName(" ​ ")).toBe("Unnamed device");
  });
});

describe("the banner page", () => {
  it("keeps a claimed name quoted and escaped beside the stand-in and device ID", () => {
    const view = { label: "A Mac", shortId: "VEE7", startedAt: 0, controlling: true };
    expect(bannerHtml({ ...view, claimedLabel: "M5" })).toContain(
      'A Mac, calls itself "M5"</span><span id="fixed"> (ID VEE7) is controlling',
    );
    const hostile = bannerHtml({ ...view, claimedLabel: '"><img>&' });
    expect(hostile).toContain('calls itself "&#62;&#60;img&#62;&#38;"');
    expect(hostile).not.toContain("<img>");
    for (const claim of ['M5" (Office Mac, ID Q4MX', "M5“”‘’ (Office Mac, ID Q4MX)"]) {
      expect(bannerHtml({ ...view, claimedLabel: claim })).toContain(
        'A Mac, calls itself "M5 Office Mac, ID Q4MX"</span><span id="fixed"> (ID VEE7)',
      );
    }
  });

  it("keeps the verified ID and the status visible however long the claim is (1519 AC-52)", () => {
    const claim = "W".repeat(500);
    const html = bannerHtml({
      label: "A Mac",
      shortId: "VEE7",
      startedAt: 0,
      controlling: true,
      claimedLabel: claim,
    });
    // Only the names can shrink: they sit in #name, which ends in an ellipsis.
    const name = /<span id="name">(.*?)<\/span>/.exec(html)?.[1];
    expect(name).toBe(`A Mac, calls itself "${"W".repeat(59)}…"`);
    expect(html).toContain('<span id="fixed"> (ID VEE7) is controlling this screen</span>');
  });
});

describe("what the windows may send", () => {
  it("accepts the three answers for a session and Stop, and nothing else", () => {
    expect(parseWindowAction({ window: "prompt", sid: SID, answer: "once" })).toEqual({
      window: "prompt",
      sid: SID,
      answer: "once",
    });
    expect(parseWindowAction({ window: "banner", action: "stop" })).toEqual({
      window: "banner",
      action: "stop",
    });
    for (const bad of [
      null,
      "once",
      { window: "prompt", answer: "once" },
      { window: "prompt", sid: SID, answer: "allow" },
      { window: "prompt", sid: 7, answer: "once" },
      { window: "banner", action: "enable" },
      { window: "settings", action: "stop" },
    ])
      expect(parseWindowAction(bad)).toBeNull();
  });
});

describe("control wording (1519)", () => {
  const view = {
    sid: "s",
    label: "Work <laptop>",
    shortId: "7F3A",
    stage: "ask" as const,
    kind: "control" as const,
    code: "482913",
    expiresAt: 1,
  };

  it("asks to control with Deny and Always allow control only, and never shows a code", () => {
    const html = promptHtml(view);
    expect(html).toContain("Work &#60;laptop&#62; (ID 7F3A) wants to control this Mac");
    expect(html).toContain('<button id="deny">Deny</button>');
    expect(html).toContain('<button id="always" class="primary">Always allow control</button>');
    expect(html).not.toContain('id="once"');
    expect(html).not.toContain("482");
    expect(html).toContain('data-kind="control"');
  });

  it("says before consent that control can type anywhere, password fields included (D-17, AC-53)", () => {
    const html = promptHtml(view);
    expect(html).toContain("It can type anywhere, password fields included.");
    expect(html).toContain("A banner stays on screen while it controls, with Stop.");
    // The view prompt says nothing about typing.
    expect(promptHtml({ ...view, kind: undefined } as never)).not.toContain(
      "password fields included",
    );
  });
});

describe("a device linked to one of the owner's machines", () => {
  const M5 = {
    environmentId: "env-office",
    name: "M5",
    detail: "Office MacBook Pro",
    color: "teal",
  };
  const linked = { ...ask, label: "A Mac", shortId: "Q4MX", machine: M5 };
  const dot = '<span class="dot" style="background:#0e8177"></span>';

  it("is named as this Mac names that machine, with its detail, ID and colour", () => {
    expect(viewerHtml(linked)).toBe(`${dot}M5 (Office MacBook Pro, ID Q4MX)`);
    // No detail, or no colour this build knows: the name and the ID alone.
    expect(viewerHtml({ ...linked, machine: { environmentId: "e", name: "M5" } })).toBe(
      "M5 (ID Q4MX)",
    );
    expect(
      viewerHtml({ ...linked, machine: { environmentId: "e", name: "M5", color: "chartreuse" } }),
    ).toBe("M5 (ID Q4MX)");
    // Not linked: the approved name, as before.
    expect(viewerHtml({ label: "A Mac", shortId: "Q4MX" })).toBe("A Mac (ID Q4MX)");
  });

  it("shows on the view prompt, the control prompt and both banners", () => {
    const who = `${dot}M5 (Office MacBook Pro, ID Q4MX)`;
    expect(promptHtml(linked)).toContain(`<h1 id="title">${who} wants to view this Mac's screen`);
    expect(promptHtml({ ...linked, kind: "control" })).toContain(
      `<h1 id="title">${who} wants to control this Mac</h1>`,
    );
    const banner = { label: "A Mac", shortId: "Q4MX", machine: M5, startedAt: 0 };
    const parts = `<span id="name">${dot}M5 (Office MacBook Pro,</span><span id="fixed"> ID Q4MX)`;
    expect(bannerHtml(banner)).toContain(`${parts} is viewing this screen</span>`);
    expect(bannerHtml({ ...banner, controlling: true })).toContain(
      `${parts} is controlling this screen</span>`,
    );
    // The stand-in the device was approved under is not shown beside the machine's name.
    for (const html of [promptHtml(linked), bannerHtml(banner)])
      expect(html).not.toContain("A Mac");
  });

  it("says what the device calls itself only when that adds something", () => {
    const line = (claimedLabel: string) => promptHtml({ ...linked, claimedLabel });
    expect(line("SpecWithCode Desktop")).toContain(
      'It calls itself "SpecWithCode Desktop". The name above is this Mac\'s own name for that machine.',
    );
    // The same as the name or the detail already shown: no second line.
    for (const same of ["M5", "Office MacBook Pro"])
      expect(line(same)).not.toContain("calls itself");
    expect(promptHtml(linked)).not.toContain("calls itself");
    expect(promptHtml({ ...linked, kind: "control", claimedLabel: "Other" })).toContain(
      'It calls itself "Other".',
    );
  });

  it("escapes every part, and lets a colour in only as one of the app's own", () => {
    const hostile = {
      environmentId: "env",
      name: "<img src=x onerror=alert(1)>",
      detail: '"><script>alert(2)</script>',
      color: 'red;background:url("https://example.test/x")',
    };
    for (const html of [
      promptHtml({ ...linked, machine: hostile }),
      promptHtml({ ...linked, kind: "control", machine: hostile }),
      bannerHtml({ label: "A Mac", shortId: "Q4MX", machine: hostile, startedAt: 0 }),
    ]) {
      expect(html).not.toMatch(/<img|<script|example\.test|url\(/);
      expect(html).not.toContain('class="dot" style');
      expect(html).toContain("&#60;img src=x onerror=alert(1)&#62;");
    }
    // A colour name that is a property of every object is still no colour.
    for (const color of ["constructor", "__proto__", "toString"])
      expect(viewerHtml({ ...linked, machine: { ...M5, color } })).not.toContain("<span");
    // Long names stay one short line each.
    const long = viewerHtml({ ...linked, machine: { ...M5, name: "n".repeat(300) } });
    expect(long).toContain(`${"n".repeat(59)}…`);
  });
});

describe("Can unlock in the control prompt (1958, AC-76)", () => {
  const SENTENCE =
    "It can also type this Mac's login password at the lock screen to unlock it. That password also opens the keychain and FileVault. Persi never keeps it.";
  const control = { ...ask, kind: "control" as const };

  it("shows a ticked Can unlock box with the exact sentence beside it", () => {
    const html = promptHtml(control);
    expect(html).toContain(
      '<input type="checkbox" id="canUnlock" checked aria-describedby="canUnlockNote"',
    );
    expect(html).toMatch(
      /<label class="check"><input [^>]*id="canUnlock"[^>]*> Can unlock this Mac<\/label>/,
    );
    // Word for word: the apostrophes are not escaped into entities.
    expect(html).toContain(`<p class="soft small" id="canUnlockNote">${SENTENCE}</p>`);
    // The box sits before the buttons, so it is read before Always allow is clicked.
    expect(html.indexOf('id="canUnlock"')).toBeLessThan(html.indexOf('id="always"'));
    expect(html).not.toContain("<script");
  });

  it("never shows the box or the sentence on the view prompt", () => {
    for (const html of [promptHtml(ask), promptHtml({ ...ask, code: "482913" })]) {
      expect(html).not.toContain('id="canUnlock"');
      expect(html).not.toContain("Can unlock");
      expect(html).not.toContain("login password");
    }
  });

  it("gives the control prompt its own, taller size", () => {
    expect(promptSize("control")).toBe(SCREEN_SHARE_CONTROL_PROMPT_SIZE);
    expect(promptSize(undefined)).toBe(SCREEN_SHARE_PROMPT_SIZE);
    expect(SCREEN_SHARE_CONTROL_PROMPT_SIZE.width).toBe(SCREEN_SHARE_PROMPT_SIZE.width);
    expect(SCREEN_SHARE_CONTROL_PROMPT_SIZE.height).toBeGreaterThan(
      SCREEN_SHARE_PROMPT_SIZE.height,
    );
    expect(promptHtml(control)).toContain(
      `height: ${SCREEN_SHARE_CONTROL_PROMPT_SIZE.height - 4}px`,
    );
    expect(promptHtml(ask)).toContain(`height: ${SCREEN_SHARE_PROMPT_SIZE.height - 4}px`);
  });

  it("takes unlock only as true with Always allow, and drops it from any other answer", () => {
    expect(
      parseWindowAction({ window: "prompt", sid: SID, answer: "always", unlock: true }),
    ).toEqual({
      window: "prompt",
      sid: SID,
      answer: "always",
      unlock: true,
    });
    // An unticked box sends no field: Always allow without unlock.
    expect(parseWindowAction({ window: "prompt", sid: SID, answer: "always" })).toEqual({
      window: "prompt",
      sid: SID,
      answer: "always",
    });
    for (const [answer, unlock] of [
      ["always", "yes"],
      ["always", 1],
      ["always", false],
      ["once", true],
      ["deny", true],
    ] as const) {
      const action = parseWindowAction({ window: "prompt", sid: SID, answer, unlock });
      expect(action).toEqual({ window: "prompt", sid: SID, answer });
      expect(action).not.toHaveProperty("unlock");
    }
  });
});
