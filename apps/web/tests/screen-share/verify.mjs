// Build with vp build --config apps/web/tests/screen-share/vite.config.ts first.
// Usage: node apps/web/tests/screen-share/verify.mjs /absolute/owned/report-dir
// Supply the installed Playwright entry via STUDIO_PLAYWRIGHT_MODULE. Headless only.
import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
process.env.PWDEBUG = "0";
process.env.PLAYWRIGHT_HTML_OPEN = "never";
const { chromium } = await import(NodeURL.pathToFileURL(process.env.STUDIO_PLAYWRIGHT_MODULE).href);
const root = NodePath.resolve(".artifacts/screen-share/site");
const output = NodePath.resolve(process.argv[2] ?? ".artifacts/screen-share/evidence");
await NodeFSP.mkdir(output, { recursive: true });
const server = NodeHttp.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const file = NodePath.resolve(root, `.${pathname === "/" ? "/index.html" : pathname}`);
    if (!file.startsWith(`${root}${NodePath.sep}`)) {
      res.writeHead(403).end();
      return;
    }
    const mime = file.endsWith(".js")
      ? "text/javascript"
      : file.endsWith(".css")
        ? "text/css"
        : "text/html";
    res.writeHead(200, { "Content-Type": mime });
    res.end(await NodeFSP.readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.STUDIO_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.STUDIO_CHROMIUM_EXECUTABLE }
    : {}),
});
const receipt = { headless: true, checks: [], screenshots: [] };
const check = (name) => receipt.checks.push(name);
const CONFIRM_CODE = 19;
try {
  for (const theme of ["light", "dark"]) {
    for (const width of [1280, 390]) {
      const tag = `${theme}-${width}`;
      const page = await browser.newPage({ viewport: { width, height: 1000 } });
      await page.route("**/*", (route) =>
        route.request().url().startsWith(origin) ? route.continue() : route.abort(),
      );
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/?theme=${theme}`);
      const at = (id) => page.locator(`[data-case="${id}"]`);
      await at("settings").locator("[data-screen-share-settings]").waitFor();

      // This machine: on, one device always allowed, four sessions, nothing to fix.
      const settings = at("settings");
      const toggle = settings.locator("[data-screen-share-switch]");
      NodeAssert.equal(await toggle.getAttribute("aria-checked"), "true");
      NodeAssert.equal(await settings.locator("[data-screen-share-grant]").count(), 1);
      NodeAssert.match(
        await settings.locator("[data-screen-share-grant]").innerText(),
        /Work laptop/,
      );
      NodeAssert.match(await settings.locator("[data-screen-share-grant]").innerText(), /7F3A/);
      NodeAssert.equal(await settings.locator("[data-screen-share-session]").count(), 4);
      NodeAssert.equal(await settings.locator('[data-screen-share-session="refused"]').count(), 1);
      NodeAssert.match(
        await settings.locator('[data-screen-share-session="refused"]').innerText(),
        /Not shown[\s\S]*nobody answered/,
      );
      NodeAssert.equal(await settings.locator("[data-screen-share-notice]").count(), 0);
      NodeAssert.match(
        await settings.innerText(),
        /Turning it on asks for Touch ID or your password/,
      );
      check(`${tag}: settings show the switch, the allowed device and the sessions`);

      // With things to fix: three notices, the Screen Recording row, and who is viewing.
      const notices = at("notices");
      NodeAssert.equal(await notices.locator("[data-screen-share-notice]").count(), 3);
      NodeAssert.match(await notices.innerText(), /could not save a change/);
      NodeAssert.match(
        await notices.innerText(),
        /Another program holds this machine's screen sharing link/,
      );
      NodeAssert.match(await notices.innerText(), /could not be read/);
      const recording = notices.locator('[data-screen-share-recording-ready="blocked"]');
      NodeAssert.match(await recording.innerText(), /Show this screen[\s\S]*Not allowed in macOS/);
      NodeAssert.match(
        await recording.innerText(),
        /Screen & System Audio Recording, then quit and reopen/,
      );
      NodeAssert.doesNotMatch(await recording.innerText(), /minus|remove/i);
      await recording.getByRole("button", { name: "Open System Settings" }).click();
      await recording.getByRole("button", { name: "Quit and reopen" }).click();
      NodeAssert.ok((await page.evaluate(() => window.__calls)).includes("open-screen-recording"));
      NodeAssert.ok((await page.evaluate(() => window.__calls)).includes("relaunch"));
      NodeAssert.equal(
        await settings.locator('[data-screen-share-recording-ready="ready"]').count(),
        1,
      );
      NodeAssert.match(
        await notices.locator("[data-screen-share-active]").innerText(),
        /Work laptop is viewing this screen/,
      );
      check(`${tag}: a taken link, a missing permission and an unreadable store are each said`);

      // Anywhere but at the machine: one sentence, no control.
      const elsewhere = at("elsewhere");
      NodeAssert.match(await elsewhere.innerText(), /Turn this on at that machine\./);
      NodeAssert.equal(await elsewhere.locator("button, [role=switch]").count(), 0);
      check(`${tag}: away from the machine there is no switch`);

      // Waiting: words, no picture, a way out.
      const waiting = at("waiting");
      NodeAssert.match(
        await waiting.locator("[data-screen-message]").innerText(),
        /Waiting for someone at Mac Studio to allow it/,
      );
      NodeAssert.equal(await waiting.locator("[data-screen-picture]").isVisible(), false);
      NodeAssert.equal(await waiting.getByRole("button", { name: "Cancel" }).count(), 1);

      // The code: a wrong one is not sent, the right one is.
      const code = at("code");
      const field = code.getByRole("textbox");
      await field.fill("000000");
      await code.getByRole("button", { name: "Continue" }).click();
      await code.getByText("That is not the code. 2 tries left.").waitFor();
      NodeAssert.deepEqual(await page.evaluate(() => window.__sent), []);
      NodeAssert.equal(await code.locator("[data-screen-picture]").isVisible(), false);
      await field.fill("482 913");
      NodeAssert.equal(await field.inputValue(), "482913");
      await code.getByRole("button", { name: "Continue" }).click();
      await code.getByText("Checking the code with Mac Studio…").waitFor();
      NodeAssert.deepEqual(await page.evaluate(() => window.__sent), [
        { type: CONFIRM_CODE, code: "482913" },
      ]);
      check(`${tag}: a wrong code stays on the device; the right one is sent once`);

      // Live: the picture, that it is view only, the time left, the displays, End.
      const live = at("live");
      const picture = live.locator("[data-screen-picture]");
      await picture.waitFor({ state: "visible" });
      NodeAssert.equal(await picture.evaluate((canvas) => canvas.width), 1280);
      const painted = await picture.evaluate((canvas) => {
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        const seen = new Set();
        for (let index = 0; index < data.length; index += 4 * 997)
          seen.add(`${data[index]},${data[index + 1]},${data[index + 2]}`);
        return seen.size;
      });
      NodeAssert.ok(painted > 20, "the picture is not blank");
      NodeAssert.equal(await live.locator("[data-screen-status]").innerText(), "Live, view only");
      NodeAssert.match(
        await live.locator("[data-screen-time-left]").innerText(),
        /Ends in 1 h 59 min/,
      );
      NodeAssert.equal(await live.locator("[data-screen-displays] [role=radio]").count(), 2);
      NodeAssert.equal(
        await live.locator('[data-screen-displays] [aria-checked="true"]').innerText(),
        "Built-in display",
      );
      NodeAssert.equal(await live.locator("[data-screen-message]").count(), 0);
      const box = await picture.boundingBox();
      const frame = await live.locator("[data-screen-viewer]").boundingBox();
      NodeAssert.ok(box.width <= frame.width + 1 && box.height <= frame.height, "the picture fits");
      check(`${tag}: live shows the picture inside its frame with status, time and displays`);

      // Locked, another key, sharing off: each says what it is.
      NodeAssert.match(await at("locked").innerText(), /Mac Studio is locked/);
      NodeAssert.equal(await at("locked").locator("[data-screen-status]").innerText(), "Locked");
      const changed = at("key-changed");
      NodeAssert.match(await changed.innerText(), /This is not the key Mac Studio used before/);
      NodeAssert.match(await changed.innerText(), /Nothing was shown/);
      NodeAssert.equal(
        await changed.getByRole("button", { name: "View again", exact: true }).count(),
        0,
      );
      await changed.getByRole("button", { name: "Forget saved key and view again" }).click();
      NodeAssert.ok((await page.evaluate(() => window.__calls)).includes("forget-key"));
      NodeAssert.match(await at("off").innerText(), /Screen sharing is off on Mac Studio/);
      NodeAssert.match(await at("off").innerText(), /only be turned on at that machine/);
      NodeAssert.equal(await at("off").getByRole("button", { name: "View again" }).count(), 1);
      check(`${tag}: locked, a changed key and sharing off are told apart`);

      // Control (1519): blocked shows the button off with the step at the machine; ready asks.
      const blockedView = at("control-blocked");
      const request = blockedView.locator("[data-screen-request-control]");
      NodeAssert.equal(await request.isDisabled(), true);
      NodeAssert.equal(await request.getAttribute("data-screen-control-blocked"), "accessibility");
      NodeAssert.match(
        await blockedView.locator("[data-screen-control-note]").innerText(),
        /On Mac Studio: turn on SpecWithCode in System Settings > Privacy & Security > Device Control and Data Access\./,
      );
      NodeAssert.match(
        await blockedView.locator("[data-screen-control-note]").innerText(),
        /turn it off and on again\. If control is still refused[\s\S]*remove it with the minus button, then add it again with the plus button/,
      );
      const ready = at("control-ready").locator("[data-screen-request-control]");
      NodeAssert.equal(await ready.isDisabled(), false);
      NodeAssert.equal(await at("live").locator("[data-screen-request-control]").count(), 0);
      const here = at("control-blocked-here").locator("[data-screen-share-control-ready]");
      NodeAssert.equal(await here.getAttribute("data-screen-share-control-ready"), "accessibility");
      NodeAssert.match(await here.innerText(), /Not allowed in macOS/);
      NodeAssert.match(
        await here.innerText(),
        /Privacy & Security > Device Control and Data Access\./,
      );
      NodeAssert.match(await here.innerText(), /Already on there\?/);
      NodeAssert.doesNotMatch(await here.innerText(), /Accessibility/);
      await here.getByRole("button", { name: "Open System Settings" }).click();
      NodeAssert.ok((await page.evaluate(() => window.__calls)).includes("open-accessibility"));
      await here.getByRole("button", { name: "Reset and ask again" }).click();
      await here.locator('[data-screen-share-control-reset="done"]').waitFor();
      NodeAssert.ok(
        (await page.evaluate(() => window.__calls)).includes("reset-accessibility:works"),
      );
      // A refused reset says why and gives the steps by hand.
      const refused = at("control-reset-fails").locator("[data-screen-share-control-ready]");
      await refused.getByRole("button", { name: "Reset and ask again" }).click();
      NodeAssert.match(
        await refused.locator('[data-screen-share-control-reset="failed"]').innerText(),
        /Could not reset: tccutil exited with 1\. In the list, remove SpecWithCode/,
      );
      // Once the Mac says control can work, no note about the reset is left behind.
      const fixed = at("control-reset-fixes").locator("[data-screen-share-control-ready]");
      await fixed.getByRole("button", { name: "Reset and ask again" }).click();
      await at("control-reset-fixes")
        .locator('[data-screen-share-control-ready="ready"]')
        .waitFor();
      NodeAssert.equal(
        await at("control-reset-fixes").locator("[data-screen-share-control-reset]").count(),
        0,
      );
      NodeAssert.match(await at("control-reset-fixes").innerText(), /Allowed/);
      NodeAssert.equal(
        await at("settings").locator("[data-screen-share-control-ready]").count(),
        0,
      );
      check(
        `${tag}: control blocked says why on both machines, by the macOS list name; Open System Settings and Reset call the app`,
      );

      // Control worked on an earlier version: the row says the switch is likely stale (1519).
      const stale = at("control-stale-here").locator('[data-screen-share-control-stale="likely"]');
      NodeAssert.match(await stale.innerText(), /earlier version of SpecWithCode/);
      NodeAssert.match(await stale.innerText(), /Turn SpecWithCode off and on again/);
      NodeAssert.equal(await here.locator('[data-screen-share-control-stale="likely"]').count(), 0);
      check(`${tag}: a likely stale control switch is named, toggle first`);

      // Another machine's card: the line, the steps on that machine, and the ask (1519).
      NodeAssert.match(await at("card-ready").innerText(), /Ready to view and control\./);
      NodeAssert.equal(await at("card-ready").locator("[data-screen-share-ask-setup]").count(), 0);
      const control = at("card-control");
      NodeAssert.match(
        await control.innerText(),
        /Viewing ready · control needs Device Control and Data Access on Mac Studio/,
      );
      const steps = await control.locator("[data-screen-share-steps] li").allInnerTexts();
      NodeAssert.equal(steps.length, 2);
      NodeAssert.ok(steps.every((step) => step.startsWith("On Mac Studio: ")));
      const all = await at("card-all").locator("[data-screen-share-steps] li").allInnerTexts();
      NodeAssert.equal(all.length, 4);
      NodeAssert.match(all[0], /turn on Screen sharing/);
      NodeAssert.match(all[1], /Screen & System Audio Recording/);
      NodeAssert.match(all[2], /Device Control and Data Access/);
      NodeAssert.match(all[3], /turn it off and on again/);
      const ask = control.getByRole("button", { name: "Ask Mac Studio to set up" });
      await ask.click();
      NodeAssert.ok((await page.evaluate(() => window.__calls)).includes("ask-setup"));
      NodeAssert.equal(await ask.isDisabled(), true);
      NodeAssert.match(
        await at("card-closed").innerText(),
        /SpecWithCode is not open on Mac Studio/,
      );
      NodeAssert.match(
        await at("card-old").innerText(),
        /Update SpecWithCode on Mac Studio to see what screen sharing needs there/,
      );
      NodeAssert.equal(await at("card-old").locator("[data-screen-share-ask-setup]").count(), 0);
      NodeAssert.match(
        await at("card-unsupported").innerText(),
        /Mac Studio cannot share its screen/,
      );
      NodeAssert.equal(
        await at("card-unsupported").locator("[data-screen-share-ask-setup]").count(),
        0,
      );
      const pending = at("recording-pending").locator(
        '[data-screen-share-recording-ready="pending"]',
      );
      NodeAssert.match(await pending.innerText(), /Allowed, reopen to apply/);
      NodeAssert.equal(
        await pending.getByRole("button", { name: "Open System Settings" }).count(),
        0,
      );
      NodeAssert.equal(await pending.getByRole("button", { name: "Quit and reopen" }).count(), 1);
      check(
        `${tag}: Windows and Linux say they cannot share; a new Screen Recording grant says reopen`,
      );
      check(
        `${tag}: another machine's card says what it needs, each step on that machine, and asks once`,
      );

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      NodeAssert.equal(overflow, false, "no horizontal scroll");
      const shoot = async (name, locator) => {
        const file = NodePath.join(output, `${name}-${tag}.png`);
        await (locator ?? page).screenshot(
          locator ? { path: file } : { path: file, fullPage: true },
        );
        receipt.screenshots.push(file);
      };
      await shoot("screen-share-all");
      if (width === 1280) {
        await shoot("screen-share-settings", settings);
        await shoot("screen-share-viewer-live", live);
        await shoot("screen-share-viewer-code", code);
        await shoot("screen-share-viewer-control-blocked", blockedView);
        await shoot("screen-share-settings-control-not-allowed", at("control-blocked-here"));
        await shoot("screen-share-settings-needs", at("notices"));
        await shoot("screen-share-settings-control-stale", at("control-stale-here"));
        await shoot("screen-share-card-control", control);
        await shoot("screen-share-card-all", at("card-all"));
      }

      // The controls do what they say: Remove drops the device, the switch turns off.
      await settings.getByRole("button", { name: "Remove" }).click();
      await settings.getByText("None. Each device asks at this machine").waitFor();
      await toggle.click();
      NodeAssert.equal(await toggle.getAttribute("aria-checked"), "false");
      NodeAssert.deepEqual(
        (await page.evaluate(() => window.__calls)).filter(
          (call) =>
            !call.startsWith("forget") &&
            call !== "open-accessibility" &&
            call !== "open-screen-recording" &&
            call !== "relaunch" &&
            call !== "ask-setup" &&
            !call.startsWith("reset-accessibility"),
        ),
        ["remove:thumb-laptop", "enabled:false"],
      );
      check(`${tag}: Remove and the switch call this machine's app`);

      NodeAssert.deepEqual(errors, []);
      await page.close();
    }
  }
  // 1519: where keys go while controlling. The real input hook, a page that keeps
  // re-rendering, and a button outside the picture.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin) ? route.continue() : route.abort(),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/?case=control-keys`);
    const area = page.locator("[data-screen-controlling]");
    await area.waitFor();
    const keysSent = () =>
      page.evaluate(() => window.__keys.filter((key) => key.endsWith(":down")));
    // Control just started: the picture area has the keyboard without a click.
    await page.keyboard.press("KeyA");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await keysSent(), ["KeyA:down"]);
    await page.locator("[data-screen-control-note]").getByText("Keys go to").waitFor();
    check("control-keys: keys go to the machine as soon as control starts, before any click");
    // Seconds of re-rendering later, keys still go there.
    await page.waitForTimeout(1_500);
    await page.keyboard.press("KeyB");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await keysSent(), ["KeyA:down", "KeyB:down"]);
    check("control-keys: keys keep going while the page re-renders, with no click");
    // A click outside the picture takes the keys back; the note says to click the screen.
    await page.locator("[data-elsewhere]").click();
    await page.keyboard.press("KeyC");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await keysSent(), ["KeyA:down", "KeyB:down"]);
    await page.locator("[data-screen-control-note]").getByText("Click the screen").waitFor();
    check("control-keys: a click elsewhere keeps keys here and the note says so");
    // One click on the picture gives them back, and they stay.
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    await page.keyboard.type("de");
    await page.waitForTimeout(1_500);
    await page.keyboard.press("KeyF");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await keysSent(), [
      "KeyA:down",
      "KeyB:down",
      "KeyD:down",
      "KeyE:down",
      "KeyF:down",
    ]);
    check("control-keys: one click on the picture brings keys back for good");
    // Every key sent down was let go, in order: nothing is left stuck on the machine.
    const allKeys = () => page.evaluate(() => [...window.__keys]);
    NodeAssert.deepEqual(await allKeys(), [
      "KeyA:down",
      "KeyA:up",
      "KeyB:down",
      "KeyB:up",
      "KeyD:down",
      "KeyD:up",
      "KeyE:down",
      "KeyE:up",
      "KeyF:down",
      "KeyF:up",
    ]);
    check("control-keys: each key sent down is let go, and no key-up goes out on its own");
    const since = async (from) => (await allKeys()).slice(from);
    // A modifier chord: Shift held around a letter, let go in order.
    let from = (await allKeys()).length;
    await page.keyboard.down("Shift");
    await page.keyboard.press("KeyG");
    await page.keyboard.up("Shift");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await since(from), [
      "ShiftLeft:down",
      "KeyG:down",
      "KeyG:up",
      "ShiftLeft:up",
    ]);
    check("control-keys: a Shift chord goes down and up in order");
    // A key held when the window loses focus is let go then, once, not again when it lifts.
    from = (await allKeys()).length;
    await page.keyboard.down("KeyH");
    await page.waitForTimeout(100);
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await since(from), ["KeyH:down", "KeyH:up"]);
    await page.keyboard.up("KeyH");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await since(from), ["KeyH:down", "KeyH:up"]);
    check("control-keys: a key held when the window loses focus is let go once");
    // Control+Option+Escape gives the keys back: Escape is never sent, Control and Option are let go.
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    from = (await allKeys()).length;
    await page.keyboard.down("Control");
    await page.keyboard.down("Alt");
    await page.keyboard.press("Escape");
    await page.keyboard.up("Alt");
    await page.keyboard.up("Control");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await since(from), [
      "ControlLeft:down",
      "AltLeft:down",
      "ControlLeft:up",
      "AltLeft:up",
    ]);
    await page.locator("[data-screen-control-note]").getByText("Click the screen").waitFor();
    check("control-keys: Control+Option+Escape gives the keys back and leaves nothing held");
    // A key the machine cannot take is not sent, and the viewer says so once.
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    from = (await allKeys()).length;
    await page.keyboard.press("ContextMenu");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await since(from), []);
    await page.locator("[data-screen-control-note]").getByText("cannot be sent").waitFor();
    check("control-keys: a key the machine cannot take is not sent, and the note says so");
    // A key after many moves goes at once, before any send tick, after the latest move only.
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    await page.waitForTimeout(100);
    const order = await page.evaluate(() => {
      const canvas = document.querySelector("[data-screen-picture]");
      const picture = document.querySelector("[data-screen-controlling]");
      const box = canvas.getBoundingClientRect();
      const before = window.__records.length;
      for (let step = 0; step < 30; step += 1)
        canvas.dispatchEvent(
          new PointerEvent("pointermove", {
            clientX: box.left + 10 + step,
            clientY: box.top + 20,
            bubbles: true,
          }),
        );
      const key = (type, code, key) =>
        picture.dispatchEvent(
          new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }),
        );
      key("keydown", "KeyZ", "z");
      // Read before this task ends: no timer has run, so anything here went at once.
      const atOnce = window.__records.slice(before);
      key("keydown", "KeyX", "x");
      key("keyup", "KeyZ", "z");
      key("keyup", "KeyX", "x");
      return { atOnce, all: window.__records.slice(before) };
    });
    NodeAssert.deepEqual(order.atOnce, [["move", "KeyZ:down"]]);
    NodeAssert.deepEqual(order.all, [
      ["move", "KeyZ:down"],
      ["KeyX:down"],
      ["KeyZ:up"],
      ["KeyX:up"],
    ]);
    check(
      "control-keys: a key after 30 moves goes at once, after the latest move; keys keep their order and are never folded",
    );
    // This Mac's input method gets nothing to compose into: composition and inserted text from
    // it reach no element, the text field elsewhere stays empty, and the physical key goes.
    const field = page.locator("[data-ime-input]");
    const cdp = await page.context().newCDPSession(page);
    // The same calls do reach a focused text field, so their absence below means something.
    await field.click();
    await cdp.send("Input.insertText", { text: "ok" });
    NodeAssert.equal(await field.inputValue(), "ok");
    await field.fill("");
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    await page.waitForTimeout(100);
    NodeAssert.equal(
      await page.evaluate(() => {
        const picture = document.querySelector("[data-screen-controlling]");
        return document.activeElement === picture && !picture.isContentEditable;
      }),
      true,
    );
    const heardBefore = await page.evaluate(() => window.__textEvents.length);
    from = (await allKeys()).length;
    await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
    await cdp.send("Input.insertText", { text: "日本" });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      code: "KeyQ",
      key: "й",
      text: "й",
      unmodifiedText: "й",
      windowsVirtualKeyCode: 81,
      nativeVirtualKeyCode: 12,
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      code: "KeyQ",
      key: "й",
      windowsVirtualKeyCode: 81,
      nativeVirtualKeyCode: 12,
    });
    await page.waitForTimeout(100);
    NodeAssert.equal(await field.inputValue(), "");
    NodeAssert.deepEqual(
      await page.evaluate((from) => window.__textEvents.slice(from), heardBefore),
      [],
    );
    NodeAssert.deepEqual(await since(from), ["KeyQ:down", "KeyQ:up"]);
    check(
      "control-keys: no composition or text from this Mac's input method reaches any element; the raw physical code goes",
    );
    NodeAssert.deepEqual(errors, []);
    await page.close();
  }

  // 1519 AC-39: Mac shortcuts are off because this Mac has not allowed SpecWithCode in
  // Accessibility. The chip says they stay here, and the link asks macOS for Accessibility.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin) ? route.continue() : route.abort(),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/?case=control-keys&shortcuts=off`);
    await page.locator("[data-screen-controlling]").waitFor();
    const chip = page.locator("[data-screen-mac-shortcuts]");
    NodeAssert.equal((await chip.innerText()).trim(), "Mac system shortcuts stay on this Mac");
    NodeAssert.equal(await chip.getAttribute("aria-pressed"), "true");
    const access = page.getByRole("button", {
      name: "Allow SpecWithCode in Accessibility to send Mac shortcuts",
    });
    NodeAssert.equal(await access.count(), 1);
    await page.screenshot({ path: NodePath.join(output, "control-keys-shortcuts-off.png") });
    receipt.screenshots.push("control-keys-shortcuts-off.png");
    await access.click();
    await page.waitForTimeout(100);
    NodeAssert.ok(
      (await page.evaluate(() => window.__calls)).includes("request-permission:accessibility"),
    );
    check(
      "control-keys: with Mac shortcuts off the chip says they stay here, and the link asks for Accessibility",
    );
    NodeAssert.deepEqual(errors, []);
    await page.close();
  }

  // 1519 actions: the Keys bar, the open apps, Option+Tab and the bottom-edge push.
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.route("**/*", (route) =>
      route.request().url().startsWith(origin) ? route.continue() : route.abort(),
    );
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/?case=control-apps&theme=${theme}`);
    const bar = page.locator("[data-screen-actions]");
    await bar.waitFor();
    const actions = () =>
      page.evaluate(() =>
        window.__sent
          .filter((record) => record.type === 24)
          .map((record) => record.name + (record.bundleId ? `:${record.bundleId}` : "")),
      );
    const shot = NodePath.join(output, `control-apps-${theme}.png`);
    await page.locator('[data-case="control-apps"]').screenshot({ path: shot });
    receipt.screenshots.push(shot);
    if (theme === "dark") {
      NodeAssert.deepEqual(errors, []);
      await page.close();
      continue;
    }
    for (const name of ["show_dock", "mission_control", "app_grid", "spotlight", "show_desktop"])
      await bar.locator(`[data-screen-action="${name}"]`).click();
    await bar.locator("[data-screen-keys-menu]").click();
    await page.locator('[data-screen-action="previous_app"]').click();
    await bar.locator("[data-screen-keys-menu]").click();
    await page.locator('[data-screen-action="release_keys"]').click();
    NodeAssert.deepEqual(await actions(), [
      "show_dock",
      "mission_control",
      "app_grid",
      "spotlight",
      "show_desktop",
      "previous_app",
      "release_keys",
    ]);
    check("control-apps: each Keys bar button and menu item sends its action");
    const apps = bar.locator("[data-screen-app]");
    NodeAssert.equal(await apps.count(), 3);
    NodeAssert.equal(
      await bar.locator('[data-screen-app="com.google.Chrome"]').getAttribute("aria-current"),
      "true",
    );
    NodeAssert.equal(await bar.locator('[data-screen-app="com.apple.finder"] img').count(), 1);
    await bar.locator('[data-screen-app="com.apple.Notes"]').click();
    NodeAssert.equal((await actions()).at(-1), "activate:com.apple.Notes");
    await bar
      .locator("[data-screen-action-note]")
      .getByText("Notes did not come forward on Mac Studio.")
      .waitFor();
    check(
      "control-apps: the open apps show with icons and the front one marked; a click that fails says so",
    );
    // Option+Tab on this Mac is Command+Tab there; letting go of Option picks the app.
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    const fromKeys = await page.evaluate(() => window.__keys.length);
    await page.keyboard.down("Alt");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.up("Alt");
    await page.waitForTimeout(150);
    NodeAssert.deepEqual(await page.evaluate((from) => window.__keys.slice(from), fromKeys), [
      "AltLeft:down",
      "AltLeft:up",
      "MetaLeft:down",
      "Tab:down",
      "Tab:up",
      "Tab:down",
      "Tab:up",
      "MetaLeft:up",
    ]);
    check("control-apps: Option+Tab goes as Command+Tab, held until Option is let go");
    // The pointer below the picture pushes past the machine's bottom edge.
    const box = await page.locator("[data-screen-picture]").boundingBox();
    const fromMoves = await page.evaluate(() => window.__moves.length);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height - 5);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 10, { steps: 4 });
    await page.waitForTimeout(150);
    const pushed = await page.evaluate((from) => window.__moves.slice(from), fromMoves);
    NodeAssert.ok(
      pushed.some((move) => move.y > 1 && move.y <= 1.05),
      JSON.stringify(pushed),
    );
    check("control-apps: the pointer below the picture pushes past the bottom edge");
    NodeAssert.deepEqual(errors, []);
    await page.close();
  }

  // 1519 text: typing as characters, the layout hint, "Type text…", and an older Mac.
  {
    const open = async (query) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      await page.route("**/*", (route) =>
        route.request().url().startsWith(origin) ? route.continue() : route.abort(),
      );
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/?case=control-text${query}`);
      await page.locator("[data-screen-controlling]").waitFor();
      return { page, errors };
    };
    const recordsSince = (page, from) =>
      page.evaluate((from) => window.__records.slice(from), from);
    const cyrillicKey = async (cdp, code, key, modifiers = 0) => {
      for (const type of ["keyDown", "keyUp"])
        await cdp.send("Input.dispatchKeyEvent", {
          type,
          code,
          key,
          modifiers,
          ...(type === "keyDown" && modifiers === 0 ? { text: key } : {}),
          windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
        });
    };
    const keysMenu = async (page) => {
      await page.locator("[data-screen-keys-menu]").click();
      await page.locator("[data-screen-type-text-item]").waitFor();
    };

    // The same keys type other letters here (Russian) than on the Mac (ABC): the bar says which.
    const { page, errors } = await open("&layout=russian");
    const hint = page.locator("[data-screen-layout-hint]");
    NodeAssert.equal(await hint.getAttribute("data-screen-layout-hint"), "differs");
    NodeAssert.match(
      await hint.innerText(),
      /Mac Studio types with ABC, this device uses Russian: these keys type qwerty there and йцукен here\./,
    );
    await page.screenshot({ path: NodePath.join(output, "control-text-hint.png") });
    receipt.screenshots.push("control-text-hint.png");
    check("control-text: the bar says the same keys type qwerty there and йцукен here");

    // As keys (the default), a Russian й goes as its physical key, KeyQ.
    const cdp = await page.context().newCDPSession(page);
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    let from = await page.evaluate(() => window.__records.length);
    await cyrillicKey(cdp, "KeyQ", "й");
    await page.waitForTimeout(100);
    NodeAssert.deepEqual(await recordsSince(page, from), [["KeyQ:down"], ["KeyQ:up"]]);

    // One click switches to characters; the choice is kept for the next view.
    await page.locator("[data-screen-switch-characters]").click();
    await hint.waitFor({ state: "detached" });
    NodeAssert.equal(
      await page.evaluate(() => localStorage.getItem("specwithcode:screen-share:keys")),
      "characters",
    );
    await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
    await page.waitForTimeout(100);
    from = await page.evaluate(() => window.__records.length);
    await cyrillicKey(cdp, "KeyQ", "й");
    await page.keyboard.down("Shift");
    await cyrillicKey(cdp, "KeyQ", "Й", 8);
    await page.keyboard.up("Shift");
    // Command+C, an arrow, Return and Space still go as keys.
    await page.keyboard.down("Meta");
    await cyrillicKey(cdp, "KeyC", "с", 4);
    await page.keyboard.up("Meta");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    await page.waitForTimeout(150);
    const asCharacters = (await recordsSince(page, from)).flat().filter((word) => word !== "move");
    // Shift with й typed Й here: Й goes as text, with no key code, between Shift's down and up.
    NodeAssert.deepEqual(asCharacters, [
      "text:й",
      "ShiftLeft:down",
      "text:Й",
      "ShiftLeft:up",
      "MetaLeft:down",
      "KeyC:down",
      "KeyC:up",
      "MetaLeft:up",
      "ArrowLeft:down",
      "ArrowLeft:up",
      "Enter:down",
      "Enter:up",
      "Space:down",
      "Space:up",
    ]);
    check(
      "control-text: as characters, й and Й go as text with no key code; Command+C, arrows, Return and Space still go as keys",
    );

    // A letter the browser composed with its marks (U+1E0D U+0307) goes as that one character.
    from = await page.evaluate(() => window.__records.length);
    // Chromium's input layer holds one code point in `key`, so the event the UI Events spec allows
    // is dispatched on the focused picture as the browser would deliver it.
    await page.evaluate(() => {
      for (const type of ["keydown", "keyup"])
        document.activeElement.dispatchEvent(
          new KeyboardEvent(type, {
            key: "\u1e0d\u0307",
            code: "KeyD",
            bubbles: true,
            cancelable: true,
          }),
        );
    });
    await page.waitForTimeout(100);
    NodeAssert.deepEqual((await recordsSince(page, from)).flat(), ["text:\u1e0d\u0307"]);
    // Option+Tab holds Command there: Q then goes as a key under it (quit in the switcher), not œ.
    from = await page.evaluate(() => window.__records.length);
    await page.keyboard.down("Alt");
    await page.keyboard.press("Tab");
    await cyrillicKey(cdp, "KeyQ", "œ", 1);
    await page.keyboard.up("Alt");
    await page.waitForTimeout(150);
    const chord = (await recordsSince(page, from)).flat();
    NodeAssert.ok(chord.includes("KeyQ:down"), JSON.stringify(chord));
    NodeAssert.ok(!chord.some((word) => word.startsWith("text:")), JSON.stringify(chord));
    NodeAssert.ok(
      chord.indexOf("MetaLeft:down") < chord.indexOf("KeyQ:down") &&
        chord.indexOf("KeyQ:down") < chord.lastIndexOf("MetaLeft:up"),
      JSON.stringify(chord),
    );
    check(
      "control-text: a composed letter goes as one character; under an Option+Tab chord's Command, Q goes as a key, not as text",
    );
    // Option's key-up after Option+Tab never reached this window: the next key, which says no
    // Option is held, ends the chord first and goes as its character.
    from = await page.evaluate(() => window.__records.length);
    await page.keyboard.down("Alt");
    await page.keyboard.press("Tab");
    await cyrillicKey(cdp, "KeyQ", "й");
    await page.waitForTimeout(150);
    const missed = (await recordsSince(page, from)).flat();
    await page.keyboard.up("Alt");
    NodeAssert.ok(missed.includes("text:й"), JSON.stringify(missed));
    NodeAssert.ok(!missed.includes("KeyQ:down"), JSON.stringify(missed));
    NodeAssert.ok(missed.indexOf("MetaLeft:up") < missed.indexOf("text:й"), JSON.stringify(missed));
    check(
      "control-text: a missed Option-up after Option+Tab ends the chord, and the next key goes as its character",
    );

    // "Type text…": the text box is this window's while it is open; Type sends paced, bounded records.
    await keysMenu(page);
    await page.locator("[data-screen-type-text-item]").click();
    const dialog = page.locator("[data-screen-type-text]");
    await dialog.waitFor();
    const keysBefore = await page.evaluate(() => window.__records.length);
    const box = dialog.locator("[data-screen-type-text-box]");
    const line = "Привет, мир! Hello, world. ";
    const text = `${line.repeat(8)}\nsecond line\tafter a tab 👍🏽`;
    await box.fill(text);
    await box.press("End");
    NodeAssert.equal(await page.evaluate(() => window.__records.length), keysBefore);
    await dialog.locator("[data-screen-type-text-go]").click();
    await dialog.locator('[data-screen-type-text-progress="done"]').waitFor({ timeout: 10_000 });
    NodeAssert.match(
      await dialog.locator("[data-screen-type-text-progress]").innerText(),
      /Typed \d+ characters on Mac Studio\./,
    );
    const runs = await page.evaluate(() => window.__typed);
    NodeAssert.ok(runs.length >= 3, `records: ${runs.length}`);
    const typedWords = runs.flatMap((record) => record.events);
    for (const record of runs) NodeAssert.ok(record.events.length <= 4, JSON.stringify(record));
    for (const word of typedWords)
      if (word.startsWith("text:")) NodeAssert.ok(word.length - 5 <= 20, word);
    NodeAssert.equal(
      typedWords
        .map((word) =>
          word.startsWith("text:")
            ? word.slice(5)
            : word === "Enter:down"
              ? "\n"
              : word === "Tab:down"
                ? "\t"
                : "",
        )
        .join(""),
      text,
    );
    const gaps = runs.slice(1).map((record, index) => record.at - runs[index].at);
    NodeAssert.ok(Math.min(...gaps) >= 35, `gaps ${gaps.join(",")}`);
    check(
      `control-text: Type text… sent ${runs.length} records of at most 4 events, each text event at most 20 code units, about 50 ms apart; Return and Tab went as keys`,
    );
    await page.screenshot({ path: NodePath.join(output, "control-text-typed.png") });
    receipt.screenshots.push("control-text-typed.png");
    NodeAssert.deepEqual(
      [...new Set(runs.map((record) => record.seq))],
      runs.map((_record, index) => index),
    );

    // The machine refuses a record: the run stops there, and only what it confirmed counts.
    const runOf = async () => (await page.evaluate(() => window.__typeTextSession.runs)) + 1;
    let run = await runOf();
    await box.fill("x".repeat(400));
    await page.evaluate(() => (window.__typeTextSession.refuse = 1));
    await dialog.locator("[data-screen-type-text-go]").click();
    await dialog.locator('[data-screen-type-text-reason="refused"]').waitFor();
    await page.waitForTimeout(300);
    NodeAssert.deepEqual(
      (await page.evaluate(() => window.__typed))
        .filter((record) => record.run === run)
        .map((record) => record.seq),
      [0, 1],
    );
    NodeAssert.match(
      await dialog.locator("[data-screen-type-text-progress]").innerText(),
      /Mac Studio typed 80 of 400 characters and refused the rest/,
    );
    await page.evaluate(() => (window.__typeTextSession.refuse = -1));
    check(
      "control-text: a record the machine refuses stops Type text… there, counting only what it confirmed",
    );

    // Stop while a record waits in the session (behind a picture being drawn): it is never sent.
    run = await runOf();
    await page.evaluate(() => window.__typeTextSession.hold());
    await dialog.locator("[data-screen-type-text-go]").click();
    await page.waitForFunction(() => window.__typeTextSession.waiting.length === 1);
    await page.waitForTimeout(150);
    // One record at a time: nothing more is handed over while that one waits.
    NodeAssert.equal(await page.evaluate(() => window.__typeTextSession.waiting.length), 1);
    await dialog.locator("[data-screen-type-text-stop]").click();
    await page.evaluate(() => window.__typeTextSession.release());
    await dialog.locator('[data-screen-type-text-progress="stopped"]').waitFor();
    await page.waitForTimeout(300);
    NodeAssert.deepEqual(
      (await page.evaluate(() => window.__typed)).filter((record) => record.run === run),
      [],
    );
    NodeAssert.match(
      await dialog.locator("[data-screen-type-text-progress]").innerText(),
      /Stopped after 0 of 400 characters\./,
    );
    check(
      "control-text: Stop cancels a Type text… record still waiting to be sent, and nothing of it goes",
    );

    // A lock stops the rest, for good.
    await box.fill("x".repeat(4_000));
    const typedBefore = await page.evaluate(() => window.__typed.length);
    await dialog.locator("[data-screen-type-text-go]").click();
    await page.waitForTimeout(200);
    await page.locator("[data-fixture-lock]").dispatchEvent("click");
    await dialog.locator('[data-screen-type-text-progress="stopped"]').waitFor();
    const afterLock = await page.evaluate(() => window.__typed.length);
    await page.waitForTimeout(400);
    NodeAssert.equal(await page.evaluate(() => window.__typed.length), afterLock);
    NodeAssert.ok(afterLock - typedBefore < 4_000 / 80, `${afterLock - typedBefore} records`);
    NodeAssert.match(
      await dialog.locator("[data-screen-type-text-progress]").innerText(),
      /Stopped after [\d,]+ of 4,000 characters\./,
    );
    check("control-text: a lock stops Type text… at once, and nothing more is sent");
    NodeAssert.deepEqual(errors, []);
    await page.close();

    // This device's layout cannot be read: only the Mac's input source is named.
    {
      const { page, errors } = await open("&layout=none");
      const hint = page.locator("[data-screen-layout-hint]");
      NodeAssert.equal(await hint.getAttribute("data-screen-layout-hint"), "name");
      NodeAssert.equal(
        (await hint.innerText()).trim(),
        "Mac Studio types with ABC; this device's layout cannot be read.",
      );
      NodeAssert.equal(await page.locator("[data-screen-switch-characters]").count(), 0);
      check(
        "control-text: with this device's layout unreadable, only the Mac's input source is named",
      );
      NodeAssert.deepEqual(errors, []);
      await page.close();
    }

    // A Mac from before text, or one whose running helper predates it: no characters, no Type
    // text…, and the menu says why. Keys go as keys.
    for (const old of ["1", "helper"]) {
      const { page, errors } = await open(`&layout=russian&old=${old}`);
      await page.evaluate(() =>
        localStorage.setItem("specwithcode:screen-share:keys", "characters"),
      );
      await page.reload();
      await page.locator("[data-screen-controlling]").waitFor();
      if (old === "1") NodeAssert.equal(await page.locator("[data-screen-layout-hint]").count(), 0);
      await keysMenu(page);
      const item = page.locator("[data-screen-type-text-item]");
      NodeAssert.equal(await item.getAttribute("aria-disabled"), "true");
      NodeAssert.equal(
        await page.locator('[data-screen-keys-mode="characters"]').getAttribute("aria-disabled"),
        "true",
      );
      NodeAssert.equal(
        await page.locator('[data-screen-keys-mode="keys"]').getAttribute("aria-checked"),
        "true",
      );
      NodeAssert.match(
        await page.locator("[data-screen-text-unavailable]").innerText(),
        /Update SpecWithCode on Mac Studio to type characters and text\./,
      );
      const shot = old === "1" ? "control-text-old-host.png" : "control-text-old-helper.png";
      await page.screenshot({ path: NodePath.join(output, shot) });
      receipt.screenshots.push(shot);
      await page.keyboard.press("Escape");
      await page.locator("[data-screen-picture]").click({ position: { x: 300, y: 200 } });
      const cdp = await page.context().newCDPSession(page);
      const from = await page.evaluate(() => window.__records.length);
      await cyrillicKey(cdp, "KeyQ", "й");
      await page.waitForTimeout(100);
      NodeAssert.deepEqual(await recordsSince(page, from), [["KeyQ:down"], ["KeyQ:up"]]);
      NodeAssert.deepEqual(await page.evaluate(() => window.__typed), []);
      check(
        old === "1"
          ? "control-text: against a Mac from before text, characters and Type text… are disabled with the reason, and keys go as keys"
          : "control-text: against a Mac whose running helper predates text, characters and Type text… are disabled, and keys go as keys",
      );
      NodeAssert.deepEqual(errors, []);
      await page.close();
    }
  }

  await NodeFSP.writeFile(
    NodePath.join(output, "receipt.json"),
    `${JSON.stringify(receipt, null, 2)}\n`,
  );
  console.log(JSON.stringify(receipt, null, 2));
} finally {
  await browser.close();
  server.close();
}
