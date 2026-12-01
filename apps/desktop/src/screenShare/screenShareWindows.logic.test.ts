import { describe, expect, it } from "vite-plus/test";

import {
  bannerHtml,
  bannerPosition,
  displayName,
  formatCode,
  formatElapsed,
  parseWindowAction,
  promptHtml,
  SCREEN_SHARE_BANNER_SIZE,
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
    expect(html).toMatch(/#name \{[^}]*overflow: hidden; text-overflow: ellipsis;/);
    expect(html).toMatch(/#fixed \{[^}]*flex-shrink: 0;/);
    expect(html).toMatch(/#elapsed, #stop \{[^}]*flex-shrink: 0;/);
    expect(html).toMatch(/#who \{[^}]*min-width: 0;/);
  });

  it("says who is viewing and has Stop", () => {
    const html = bannerHtml({
      label: "Work <laptop>",
      shortId: "7F3A",
      startedAt: 1_795_000_000_000,
    });
    expect(html).toContain(
      'Work &#60;laptop&#62;</span><span id="fixed"> (ID 7F3A) is viewing this screen',
    );
    expect(html).toContain('id="stop"');
    expect(html).toContain('data-started="1795000000000"');
    expect(html).not.toContain("<script");
  });
  it("is wide enough for a machine's name, its detail and its ID", () => {
    expect(SCREEN_SHARE_BANNER_SIZE.width).toBeGreaterThanOrEqual(620);
    // A longer line ends in an ellipsis; Stop stays on the bar.
    expect(bannerHtml({ label: "x", shortId: "7F3A", startedAt: 0 })).toContain(
      "text-overflow: ellipsis",
    );
  });
  it("sits at the top centre of the work area", () => {
    expect(bannerPosition({ x: 0, y: 38, width: 1512 }, { width: 520 })).toEqual({ x: 496, y: 46 });
    expect(bannerPosition({ x: 1512, y: 0, width: 2560 }, { width: 520 })).toEqual({
      x: 2532,
      y: 8,
    });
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

describe("small formats", () => {
  it("formats the code and the elapsed time", () => {
    expect(formatCode("482913")).toBe("482 913");
    expect(formatElapsed(0)).toBe("00:00");
    expect(formatElapsed(133_000)).toBe("02:13");
    expect(formatElapsed(3_733_000)).toBe("1:02:13");
    expect(formatElapsed(-5)).toBe("00:00");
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

  it("the banner says controlling while it controls", () => {
    expect(
      bannerHtml({ label: "Work laptop", shortId: "7F3A", startedAt: 0, controlling: true }),
    ).toContain("is controlling this screen");
    expect(bannerHtml({ label: "Work laptop", shortId: "7F3A", startedAt: 0 })).toContain(
      "is viewing this screen",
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
