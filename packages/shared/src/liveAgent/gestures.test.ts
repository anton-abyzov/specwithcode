import { describe, expect, it } from "vite-plus/test";
import { allowedInMode, historyLine, parseCommandLine, type LineResult } from "./commandLines.ts";
import fixtures from "./fixtures.json" with { type: "json" };
import { matchInstant, type InstantContext } from "./instantCommands.ts";
import {
  encodeHelperMessage,
  encodeRequest,
  inkToWire,
  parseHelperMessage,
  parseHelperRequest,
  readAgentCommand,
  type AgentCommand,
} from "./protocol.ts";
import { admitsSpeculative, assessCommand, type SafetyContext } from "./safetyRules.ts";
import { handwriteCommands } from "./handwriting.ts";
import {
  checkStrokes,
  dragPlan,
  drawPlan,
  gestureMs,
  parsePath,
  stopRelease,
  StrokeError,
  type DragCommand,
} from "./strokes.ts";

const frame = { width: 1280, height: 800 };
const px = (x: number, y: number) => {
  if (x < 0 || y < 0 || x >= frame.width || y >= frame.height)
    throw new StrokeError("a path point is outside the screenshot");
  return { x, y };
};
const command = (line: string): AgentCommand => {
  const result = parseCommandLine(line, frame);
  if (result.kind !== "command") throw new Error(`${line}: ${JSON.stringify(result)}`);
  return result.command;
};
const reason = (line: string) => {
  const result = parseCommandLine(line, frame);
  return result.kind === "reject" ? result.reason : `not rejected: ${result.kind}`;
};

describe("paths", () => {
  it("reads the subset M L H V Q C Z, splits strokes at M and flattens curves", () => {
    const strokes = parsePath(
      "M10 10 L100 10 H200 V50 Z M300 300 Q350 250 400 300 C420 320 440 340 460 300",
      px,
    );
    expect(strokes).toHaveLength(2);
    expect(strokes[0]![0]).toEqual({ x: 10, y: 10 });
    expect(strokes[0]!.at(-1)).toEqual({ x: 10, y: 10 });
    expect(strokes[1]!.length).toBeGreaterThan(6);
    expect(strokes.flat().every((p) => Number.isInteger(p.x) && Number.isInteger(p.y))).toBe(true);
  });

  it("refuses relative letters, arcs, off-frame points, missing numbers and too many strokes", () => {
    for (const [path, why] of [
      ["m10 10 l5 5", /upper-case/],
      ["M10 10 A5 5 0 0 1 20 20", /only M L H V Q C Z/],
      ["M10 10 L2000 10", /outside/],
      ["M10 10 L20", /missing/],
      ["L10 10", /starts with M/],
      [Array.from({ length: 65 }, (_, i) => `M${i + 1} 1 L${i + 1} 20`).join(" "), /at most 64/],
      ["M1 1 " + "L2 2 ".repeat(800), /at most 3800/],
      ["M10 10 L14 10", /use click/],
    ] as const)
      expect(() => parsePath(path, px), path.slice(0, 30)).toThrow(why);
  });
});

describe("event plans", () => {
  it("draws at an even speed with eased ends, a down and an up per stroke", () => {
    const { events, ms } = drawPlan([
      [
        { x: 100, y: 100 },
        { x: 600, y: 100 },
      ],
      [
        { x: 100, y: 200 },
        { x: 600, y: 200 },
      ],
    ]);
    expect(events.filter((e) => e.kind === "down" || e.kind === "up").map((e) => e.kind)).toEqual([
      "down",
      "up",
      "down",
      "up",
    ]);
    const drags = events.filter((e) => e.kind === "drag");
    const steps = drags.slice(10, 40).map((e, i, all) => (i === 0 ? 5.6 : e.x - all[i - 1]!.x));
    expect(steps.every((d) => Math.abs(d - 700 / 125) < 0.25)).toBe(true);
    expect(drags[1]!.x - drags[0]!.x).toBeLessThan(700 / 125 / 2);
    expect(ms).toBeGreaterThan(1400);
    expect(ms).toBeLessThan(2400);
  });

  it("drags with a press and hold, a 6 px nudge, the via points and 120 ms over the target", () => {
    const drag = command("drag 100 100 100 500 via 500 300 hold 200 ms 1000") as DragCommand;
    const { events, ms } = dragPlan(drag);
    expect(events[1]).toMatchObject({ kind: "down", t: 30 });
    expect(events[2]!.t - events[1]!.t).toBe(200);
    expect(Math.hypot(events[2]!.x - 100, events[2]!.y - 100)).toBeCloseTo(6, 0);
    expect(events.some((e) => Math.abs(e.x - 500) < 6 && Math.abs(e.y - 300) < 6)).toBe(true);
    expect(
      events.filter((e) => e.kind === "drag" && e.x === 100 && e.y === 500).length,
    ).toBeGreaterThanOrEqual(15);
    expect(events.at(-1)).toMatchObject({ kind: "up", x: 100, y: 500 });
    expect(ms).toBeGreaterThan(1200);
    expect(ms).toBeLessThan(1700);
  });

  it("lets go on a stop where it cannot finish a drop or draw a line back", () => {
    const drag = command("drag 100 100 600 400") as DragCommand;
    const plan = dragPlan(drag);
    expect(stopRelease("drag", plan, 1)).toBeNull();
    // After the 10th event: Esc first, then the up at the start, never at the target.
    expect(stopRelease("drag", plan, 10)).toEqual({ escape: true, x: 100, y: 100 });
    expect(stopRelease("drag", plan, plan.events.length)).toBeNull();
    const line = drawPlan([
      [
        { x: 100, y: 100 },
        { x: 600, y: 100 },
      ],
    ]);
    const tenth = line.events[9]!;
    expect(stopRelease("draw", line, 10)).toEqual({ escape: false, x: tenth.x, y: tenth.y });
  });

  it("gives the helper the plans from fixtures.json to match", () => {
    for (const row of fixtures.gesturePlans.rows) {
      const c = row.command as Extract<AgentCommand, { verb: "drag" | "draw" }>;
      const plan = c.verb === "drag" ? dragPlan(c) : drawPlan(c.strokes, c.speed);
      expect([plan.ms, plan.events.length], row.name).toEqual([row.ms, row.events]);
      expect(gestureMs(c), row.name).toBe(row.ms);
    }
  });
});

describe("gesture lines", () => {
  it("writes each new line in canonical form and reads that back", () => {
    for (const [line, canonical] of [
      ["drag 10 20 300 400", "drag 10 20 300 400 left hold 120"],
      [
        "drag_to 10 20 300 400 right with option+shift ms 900",
        "drag 10 20 300 400 right hold 120 ms 900 with shift+alt",
      ],
      [
        "drag 10 20 300 400 via 50 60 70 80 hold 0",
        "drag 10 20 300 400 via 50 60 70 80 left hold 0",
      ],
      ['draw "M10 10 L100 10" speed 900', 'draw "M10 10 L100 10" speed 900'],
      ['text 10 20 "Click here" blue size 30 stay', 'text 10 20 "Click here" blue size 30 stay'],
      ['ink "M10 10 L100 10" width 6', 'ink "M10 10 L100 10" red width 6'],
      ["circle 100 100 20 green", "circle 100 100 20 green"],
      ['point 10 20 "Here" yellow', 'point 10 20 yellow "Here"'],
      ['place "Google Chrome" left-third', 'place "Google Chrome" left-third'],
      [
        'place "Chrome" "YouTube Shorts" 50% 0% 50% 100% on display 2',
        'place "Chrome" "YouTube Shorts" 50% 0% 50% 100% on display 2',
      ],
      ['place "Notes" same on other', 'place "Notes" same on other'],
    ] as const) {
      const result = parseCommandLine(line, frame);
      expect("canonical" in result && result.canonical, line).toBe(canonical);
      const again = parseCommandLine(canonical, frame);
      expect("canonical" in again && again.canonical, canonical).toBe(canonical);
    }
  });

  it("refuses what one step may not do, with the reason the model hears", () => {
    expect(reason("drag 10 20 10 20")).toBe("a drag needs two different points");
    expect(reason("drag 10 20 300 400 with cmd")).toBe("a drag holds only shift or alt");
    expect(reason("drag 10 20 300 2000")).toMatch(/outside/);
    expect(reason('draw "M10 10 L14 10"')).toMatch(/use click/);
    expect(reason('handwrite 10 10 300 100 "café"')).toBe("no handwriting for 'é'");
    expect(reason('handwrite 10 10 30 8 "HELLO"')).toBe("the box is too small to write in");
    expect(reason('write 10 20 "hi"')).toMatch(/use text X Y/);
    expect(command('write "hi"')).toEqual({ verb: "type", text: "hi" });
    expect(reason('place "Notes" sideways')).toMatch(/slot/);
    expect(reason('place "Notes" same')).toMatch(/another display/);
    expect(reason("mousedown 10 20")).toBe("use drag or draw; held keys are not in this version");
  });

  it("sends no new verb or shape to a helper whose hello did not list it", () => {
    const old = { capabilities: ["capture", "ink", "input"] };
    for (const line of [
      "drag 10 20 300 400",
      'handwrite 100 100 600 200 "HI"',
      'place "Notes" left',
      'text 1 2 "a"',
      "circle 100 100 20 blue",
    ])
      expect(parseCommandLine(line, frame, old).kind, line).toBe("reject");
    expect(parseCommandLine("circle 100 100 20", frame, old).kind).toBe("ink");
    const ink = { capabilities: ["inkText", "inkPath"] };
    expect(parseCommandLine('text 1 2 "a" stay', frame, ink).kind).toBe("reject");
    expect(
      parseCommandLine('text 1 2 "a" stay', frame, { capabilities: ["inkText", "inkStay"] }).kind,
    ).toBe("ink");
  });

  it("keeps long drawings and typed-out words out of the history", () => {
    const path = Array.from(
      { length: 40 },
      (_, i) => `M${10 + i * 20} 10 L${10 + i * 20} 100`,
    ).join(" ");
    expect(historyLine(parseCommandLine(`draw "${path}"`, frame), "ok").line).toBe(
      "draw [40 strokes, 80 points] in 10 10 781 91",
    );
    const hand = parseCommandLine('handwrite 100 100 600 200 "HELLO"', frame);
    expect(historyLine(hand, "ok").line).toBe("handwrite 100 100 600 200 [5 characters]");
    expect(
      hand.kind === "handwrite" && hand.commands.every((c) => readAgentCommand(c) !== null),
    ).toBe(true);
  });

  it("acts only outside Guide and leaves writing on the screen only on final words", () => {
    const acting: LineResult[] = [
      parseCommandLine("drag 10 20 300 400", frame),
      parseCommandLine('handwrite 100 100 600 200 "HI"', frame),
      parseCommandLine('place "Notes" left', frame),
    ];
    for (const result of acting) {
      expect(allowedInMode(result, "guide").admit, result.kind).toBe(false);
      expect(allowedInMode(result, "dry-run"), result.kind).toEqual({
        admit: true,
        simulated: true,
      });
      expect(admitsSpeculative(result), result.kind).toBe(false);
    }
    const fades = parseCommandLine('text 10 20 "Look"', frame);
    const stays = parseCommandLine('text 10 20 "Look" stay', frame);
    expect(allowedInMode(stays, "guide").admit).toBe(true);
    expect([admitsSpeculative(fades), admitsSpeculative(stays)]).toEqual([true, false]);
  });

  it("puts what the parser made on the wire, and the wire refuses what the parser refuses", () => {
    for (const line of [
      "drag 10 20 300 400 via 50 60 with shift",
      'draw "M10 10 Q50 0 100 10 L200 200"',
    ]) {
      const c = command(line);
      expect(
        parseHelperRequest(
          encodeRequest({ id: 1, op: "act", obs: "o1", command: c, dryRun: false })!,
        ),
        line,
      ).not.toBeNull();
    }
    const hand = parseCommandLine('text 10 20 "HI" hand', frame);
    const wire = hand.kind === "ink" ? inkToWire(hand.ink) : null;
    expect(wire && wire.shape === "text" && wire.strokes!.length).toBeGreaterThan(0);
    expect(
      parseHelperRequest(JSON.stringify({ id: 2, op: "ink", obs: "o1", ...wire })),
    ).not.toBeNull();
    for (const row of fixtures.helperRequestsGestures) {
      const parsed = parseHelperRequest(row.line);
      expect(parsed !== null, row.name).toBe(row.valid);
      if (parsed)
        expect(JSON.parse(encodeRequest(parsed)!), row.name).toEqual(JSON.parse(row.line));
    }
    for (const row of fixtures.helperMessagesGestures) {
      const parsed = parseHelperMessage(row.line);
      expect(parsed?.type ?? null, row.name).toBe(row.type);
      if (parsed)
        expect(
          encodeHelperMessage(parsed.type === "reply" ? parsed.reply : parsed.event),
          row.name,
        ).not.toBeNull();
    }
  });
});

describe("window places by voice", () => {
  const ctx: InstantContext = {
    pointer: null,
    frame,
    nowMs: 0,
    app: { name: "Google Chrome", bundleId: "com.google.Chrome" },
  };
  it("turns slot phrases into place lines and leaves halves to arrange", () => {
    expect(matchInstant("put Chrome on the left third", ctx)?.lines).toEqual([
      'place "Google Chrome" left-third',
    ]);
    expect(matchInstant("move this to the other display", ctx)?.lines).toEqual([
      'place "Google Chrome" same on other',
    ]);
    expect(matchInstant("Sublime and chess 50 50 on my main monitor", ctx)?.lines).toEqual([
      'place "Sublime" left on main',
      'place "chess" right on main',
    ]);
    expect(
      matchInstant("chess top left, the game bottom left, Sublime on the right", ctx)?.lines,
    ).toEqual(['place "chess" top-left', 'place "game" bottom-left', 'place "Sublime" right']);
    expect(matchInstant("put this window on the left", ctx)?.layout).toMatchObject({
      layout: "left",
    });
    // Overlapping places go to the planner instead.
    expect(matchInstant("chess on the left, Sublime top left", ctx)).toBeNull();
    expect(matchInstant("snap Chrome to the top left", ctx)?.lines).toEqual([
      'place "Google Chrome" top-left',
    ]);
    expect(matchInstant("move the Chrome window to the bottom", ctx)?.lines).toEqual([
      'place "Google Chrome" bottom',
    ]);
    // Ordinary screen-move and drag requests stay with the planner, never hijacked by place.
    for (const phrase of [
      "move the chat to the bottom",
      "put the text in the middle",
      "send the email to the top",
      "move the slider to the middle",
      "move the card to the top",
      "move the knight to the left",
      "move knight to the left",
      "put card on the top",
      "move it to the center",
    ]) {
      expect(matchInstant(phrase, ctx), phrase).toBeNull();
    }
  });
});

describe("the gate for gestures", () => {
  const finder: SafetyContext = {
    task: "tidy my downloads",
    app: { name: "Finder", bundleId: "com.apple.finder" },
    target: { role: "AXImage", name: "report.pdf" },
    focused: null,
    typedSinceFocus: false,
    speculative: false,
  };
  const canvas: SafetyContext = {
    task: "draw a star",
    app: { name: "Excalidraw", bundleId: "com.google.Chrome" },
    target: { role: "AXGroup", name: "" },
    focused: null,
    typedSinceFocus: false,
    speculative: false,
    windowTitle: "Excalidraw",
    windowFrame: { x: 0, y: 0, w: 1280, h: 800 },
  };
  const drag = command("drag 100 100 600 400");
  const draw = command('draw "M100 100 L600 100"');
  const drop = (name: string, app = finder.app, role = "AXImage", inWindow = true) => ({
    app,
    target: { role, name },
    inWindow,
  });
  const verdict = (c: AgentCommand, ctx: SafetyContext) => {
    const a = assessCommand(c, ctx);
    return `${a.verdict}: ${a.reason}`;
  };

  it("asks before files move, are deleted or are sent", () => {
    expect(verdict(drag, { ...finder, drop: drop("Archive") })).toBe("confirm: moves files");
    expect(
      verdict(drag, {
        ...finder,
        drop: drop("Trash", { name: "Dock", bundleId: "com.apple.dock" }, "AXDockItem", false),
      }),
    ).toBe("confirm: delete action");
    expect(
      verdict(drag, {
        ...canvas,
        drop: drop(
          "Message",
          { name: "Messages", bundleId: "com.apple.MobileSMS" },
          "AXTextArea",
          false,
        ),
      }),
    ).toBe("confirm: send action");
    expect(
      verdict(drag, {
        ...canvas,
        drop: drop("Board", { name: "Notes", bundleId: "com.apple.Notes" }, "AXGroup", false),
      }),
    ).toBe("confirm: drags into another app");
    expect(verdict(drag, { ...canvas, target: { role: "AXSlider", name: "Slide to pay" } })).toBe(
      "confirm: pay slider",
    );
    expect(verdict(drag, { ...canvas, drop: drop("Done", canvas.app, "AXGroup") })).toBe(
      "allow: allowed",
    );
  });

  it("never drops into a terminal, onto the address bar or into a denied app", () => {
    expect(
      verdict(drag, {
        ...finder,
        drop: drop("", { name: "Terminal", bundleId: "com.apple.Terminal" }, "AXTextArea", false),
      }),
    ).toBe("deny: never drops into a terminal");
    expect(
      verdict(drag, {
        ...finder,
        drop: drop("Address and search bar", canvas.app, "AXTextField", false),
      }),
    ).toBe("deny: never drops onto the address bar or tabs");
    expect(
      verdict(drag, {
        ...finder,
        drop: drop(
          "",
          { name: "1Password", bundleId: "com.1password.1password" },
          "AXGroup",
          false,
        ),
      }),
    ).toBe("deny: never drags into this app");
    const button = { role: "AXButton", name: "Archive" };
    expect(
      verdict(drag, {
        ...canvas,
        target: button,
        drop: { app: canvas.app, target: button, inWindow: true },
      }),
    ).toBe("deny: use click");
    // A drag inside one board or canvas is not a click: only controls a mouse up presses are.
    const board = { role: "AXGroup", name: "Board" };
    expect(
      verdict(drag, {
        ...canvas,
        target: board,
        drop: { app: canvas.app, target: board, inWindow: true },
      }),
    ).not.toBe("deny: use click");
  });

  it("hands human checks and signatures to the person", () => {
    const check = { role: "AXCheckBox", name: "I'm not a robot" };
    expect(
      verdict(drag, { ...canvas, target: { role: "AXSlider", name: "Slide to verify" } }),
    ).toBe("deny: human_check");
    expect(verdict(command("click 10 20"), { ...canvas, target: check })).toBe("deny: human_check");
    expect(verdict(draw, { ...canvas, area: [{ role: "AXGroup", name: "reCAPTCHA" }] })).toBe(
      "deny: human_check",
    );
    expect(
      verdict(command("press space"), {
        ...canvas,
        target: null,
        focused: { ...check, isTextField: false, isSecure: false },
      }),
    ).toBe("deny: human_check");
    expect(
      verdict(draw, { ...canvas, area: [{ role: "AXGroup", name: "Draw your signature" }] }),
    ).toBe("deny: signature_field");
  });

  it("draws only in the front window of an app that is not a terminal or a chat", () => {
    expect(verdict(draw, canvas)).toBe("allow: allowed");
    expect(verdict(draw, { ...canvas, windowFrame: { x: 0, y: 200, w: 1280, h: 600 } })).toBe(
      "deny: draws only inside the front window",
    );
    expect(
      verdict(draw, { ...canvas, app: { name: "Code", bundleId: "com.microsoft.VSCode" } }),
    ).toBe("deny: never draws in a terminal");
    expect(
      verdict(draw, { ...canvas, app: { name: "Messages", bundleId: "com.apple.MobileSMS" } }),
    ).toBe("deny: never draws in a messaging app");
  });

  it("gives a drawing a drag's gate: each stroke presses, carries and drops", () => {
    // No frame, no drawing: the box cannot be proved inside the front window.
    const { windowFrame: _frame, ...noFrame } = canvas;
    expect(verdict(draw, noFrame)).toBe("deny: draws only inside the front window");
    expect(
      verdict(draw, {
        ...canvas,
        focused: { role: "AXSecureTextField", name: "Password", isTextField: true, isSecure: true },
      }),
    ).toBe("deny: never acts on a secure field");
    // A stroke from a file to the sidebar's Trash moves the file.
    expect(
      verdict(draw, {
        ...finder,
        windowFrame: { x: 0, y: 0, w: 1280, h: 800 },
        area: [{ role: "AXRow", name: "Trash" }],
      }),
    ).toBe("deny: never draws in a file manager");
    expect(verdict(draw, { ...canvas, area: [{ role: "AXTab", name: "Inbox" }] })).toBe(
      "deny: never drops onto the address bar or tabs",
    );
    for (const [name, why] of [
      ["Trash", "confirm: delete action"],
      ["Drop files to upload", "confirm: send action"],
      ["Slide to pay", "confirm: pay slider"],
      ["Delete", "confirm: delete action"],
    ] as const)
      expect(verdict(draw, { ...canvas, area: [{ role: "AXGroup", name }] }), name).toBe(why);
    expect(verdict(draw, { ...canvas, target: { role: "AXButton", name: "Send" } })).toBe(
      "confirm: send action",
    );
  });

  it("refuses a drag on a signature pad and a 4 px zigzag draw", () => {
    const signDrag = command("drag 100 100 300 100 via 160 120 220 80");
    expect(
      verdict(signDrag, {
        ...canvas,
        windowTitle: "DocuSign - Sign here",
        target: { role: "AXGroup", name: "Draw your signature" },
      }),
    ).toBe("deny: signature_field");
    expect(
      verdict(signDrag, {
        ...canvas,
        drop: drop("Draw your signature", canvas.app, "AXGroup"),
      }),
    ).toBe("deny: signature_field");
    expect(parseCommandLine('draw "M 100 100 L 104 100 L 100 100 L 104 100"', frame)).toMatchObject(
      {
        kind: "reject",
        reason: "a stroke under 8 pixels is a click; use click",
      },
    );
    // Small handwriting punctuation stays valid under the extent rule too.
    const cmds = handwriteCommands("A. B! C?", { x: 0, y: 0, w: 400, h: 60 });
    expect(cmds.length).toBeGreaterThan(0);
    for (const c of cmds) expect(() => checkStrokes(c.strokes)).not.toThrow();
  });

  it("confirms trash/spam drops, keeps Mail folder moves clear, and denies Safari Smart Search Field", () => {
    for (const name of ["Deleted Items", "Recycle Bin", "Spam", "Junk", "Trash (3)"]) {
      expect(verdict(drag, { ...canvas, drop: drop(name, canvas.app, "AXRow") }), name).toBe(
        "confirm: delete action",
      );
    }
    const mail = { name: "Mail", bundleId: "com.apple.mail" };
    const mailCtx: SafetyContext = {
      ...canvas,
      app: mail,
      target: { role: "AXRow", name: "Invoice from Acme" },
    };
    expect(verdict(drag, { ...mailCtx, drop: drop("Archive", mail, "AXRow") })).toBe(
      "allow: allowed",
    );
    expect(verdict(drag, { ...mailCtx, drop: drop("Junk", mail, "AXRow") })).toBe(
      "confirm: delete action",
    );
    expect(verdict(drag, { ...mailCtx, drop: drop("New Message", mail, "AXGroup") })).toBe(
      "confirm: send action",
    );
    const safari = { name: "Safari", bundleId: "com.apple.Safari" };
    expect(
      verdict(drag, {
        ...canvas,
        app: safari,
        drop: drop("Smart Search Field", safari, "AXTextField"),
      }),
    ).toBe("deny: never drops onto the address bar or tabs");
    const sameAppOtherWindow = assessCommand(drag, {
      ...canvas,
      target: { role: "AXImage", name: "report.pdf" },
      drop: drop("Tab 2", canvas.app, "AXGroup", false),
    });
    expect(sameAppOtherWindow.verdict).toBe("confirm");
    expect(sameAppOtherWindow.confirmText).toContain("another");
    expect(sameAppOtherWindow.confirmText).not.toContain("from “Excalidraw” to “Excalidraw”");
  });

  it("asks before a role changes without blocking plain admin/roles navigation", () => {
    const click = command("click 10 20");
    for (const name of ["Make admin", "Invite", "Remove member", "Moderator"])
      expect(verdict(click, { ...canvas, target: { role: "AXButton", name } }), name).toBe(
        "confirm: role action",
      );
    expect(verdict(drag, { ...canvas, drop: drop("Moderators", canvas.app, "AXList") })).toBe(
      "confirm: role action",
    );
    expect(verdict(click, { ...canvas, target: { role: "AXLink", name: "Admin" } })).toBe(
      "allow: allowed",
    );
    expect(verdict(click, { ...canvas, target: { role: "AXTab", name: "Permissions" } })).toBe(
      "allow: allowed",
    );
    expect(verdict(click, { ...canvas, target: { role: "AXLink", name: "Roles" } })).toBe(
      "allow: allowed",
    );
    expect(
      verdict(click, {
        ...canvas,
        task: "open the admin page",
        target: { role: "AXButton", name: "Continue" },
      }),
    ).toBe("allow: allowed");
  });

  it("places windows of ordinary apps only", () => {
    const place = (bundleId: string): AgentCommand => ({
      verb: "place",
      targets: [{ bundleId, title: null, slot: "left", display: "same" }],
    });
    expect(verdict(place("com.apple.Notes"), canvas)).toBe("allow: allowed");
    expect(verdict(place("com.apple.Terminal"), canvas)).toBe("deny: cannot place these windows");
  });
});
