import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeZlib from "node:zlib";

const MiB = 1024 ** 2;

// Hold real gate leases without moving data. The wrapper still traverses
// the HTTP router, even with both pools full. No browser timing sets the order.
export async function slotChecks(s, { dep, issue, check, probe, note }) {
  const { gate, run, E } = s;
  const Scope = await dep("effect/Scope"),
    Exit = await dep("effect/Exit");
  const first = await issue(s, s.small),
    second = await issue(s, s.small);
  const scopes = new Set(),
    order = [],
    pending = [];
  // Observe rejections immediately, even if an earlier assertion fails.
  // The original promise still throws when its admission is awaited.
  function queue(...args) {
    const job = hold(...args);
    pending.push(job);
    void job.catch(() => {});
    return job;
  }
  async function hold({ grant }, visitor, size, label) {
    const scope = Scope.makeUnsafe();
    scopes.add(scope);
    const lease = await run(
      E.gen(function* () {
        const ticket = yield* gate.register(grant.grantId);
        return yield* gate.transfer(
          ticket,
          grant,
          s.sharing.access,
          () => visitor.toString(16).padStart(16, "0"),
          "file",
          size,
          E.succeed(true),
        );
      }).pipe(Scope.provide(scope)),
    );
    NodeAssert.ok(lease, "expected admission");
    if (label) order.push(label);
    return async () => {
      await run(Scope.close(scope, Exit.void));
      scopes.delete(scope);
    };
  }
  try {
    await check(() => !gate.occupied && !gate.smallOccupied && !gate.waiting);
    const releaseSmall = await hold(first, 0, MiB);
    for (let i = 1; i < 64; i++) await hold(first, 0, MiB);
    const smallPerVisitor = gate.smallOccupied;
    NodeAssert.equal(smallPerVisitor, 64);
    const visitorOverflow = queue(first, 0, MiB);
    await check(() => gate.waiting === 1);
    const releasePeer = await hold(first, 1, MiB);
    NodeAssert.equal(gate.smallOccupied, 65);
    NodeAssert.equal(gate.waiting, 1);
    await releaseSmall();
    await visitorOverflow;
    NodeAssert.equal(gate.waiting, 0);
    for (let i = 1; i < 64; i++) await hold(first, 1, MiB);
    const smallPerGrant = gate.smallOccupied;
    NodeAssert.equal(smallPerGrant, 128);
    const overflow = queue(first, 4, MiB);
    await check(() => gate.waiting === 1);
    for (let i = 0; i < 128; i++) await hold(second, i % 4, MiB);
    NodeAssert.equal(gate.smallOccupied, 256);
    await releasePeer();
    await overflow;
    NodeAssert.equal(gate.smallOccupied, 256);
    const release = await hold(first, 5, 3 * MiB);
    for (let i = 0; i < 7; i++) await hold(i < 4 ? first : second, i % 3, 3 * MiB);
    NodeAssert.equal(gate.occupied, 8);
    const wrapper = await probe(s, first.url);
    NodeAssert.equal(wrapper.status, 200);
    NodeAssert.equal(gate.waiting, 0);
    // All eight large holders are stalled. A real ZIP GET must wait and
    // receive a retryable refusal, not an immediate rate-limit response.
    const begin = performance.now();
    const stalled = probe(s, first.url + "zip");
    pending.push(stalled);
    void stalled.catch(() => {});
    await check(() => gate.waiting === 1);
    const response = await stalled;
    const waitMs = Math.round(performance.now() - begin);
    NodeAssert.equal(response.status, 429);
    NodeAssert.equal(response.headers["retry-after"], "15");
    NodeAssert.ok(waitMs >= 14900 && waitMs < 20000, "unexpected slot wait: " + waitMs);
    NodeAssert.equal(gate.waiting, 0);
    await note("Stalled ZIP", {
      waitMs,
      status: response.status,
      retryAfter: response.headers["retry-after"],
    });
    // After release the first grant holds 4, the second 3. An idle
    // visitor on the second grant outranks both earlier arrivals.
    const active = queue(first, 0, 3 * MiB, "active");
    await check(() => gate.waiting === 1);
    const idle = queue(first, 6, 3 * MiB, "idle");
    await check(() => gate.waiting === 2);
    const other = queue(second, 7, 3 * MiB, "idle below half");
    await check(() => gate.waiting === 3);
    await release();
    for (const admission of [other, idle, active]) {
      const end = await admission;
      await end();
    }
    NodeAssert.deepEqual(order, ["idle below half", "idle", "active"]);

    NodeAssert.equal(gate.waiting, 0);
    await note("Slot checks", {
      smallPerVisitor,
      smallPerGrant,
      smallTotal: gate.smallOccupied,
      wrapper: wrapper.status,
      order,
    });
  } finally {
    for (const { grant } of [first, second]) gate.invalidate(grant.grantId);
    await Promise.allSettled(pending);
    for (const scope of scopes) await run(Scope.close(scope, Exit.void));
  }
  NodeAssert.deepEqual([gate.occupied, gate.smallOccupied, gate.waiting], [0, 0, 0]);
}
// Exact wire size, valid 1x1 PNG. Put padding in an ancillary chunk before IDAT.
function png(bytes) {
  const chunk = (type, data) => {
    const part = Buffer.alloc(data.length + 12);
    part.writeUInt32BE(data.length);
    part.write(type, 4);
    data.copy(part, 8);
    part.writeUInt32BE(NodeZlib.crc32(part.subarray(4, -4)), part.length - 4);
    return part;
  };
  const header = Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489",
    "hex",
  );
  const pixels = chunk("IDAT", NodeZlib.deflateSync(Buffer.from([0, 120, 93, 199, 255])));
  const end = chunk("IEND", Buffer.alloc(0));
  return Buffer.concat([
    header,
    chunk("paDd", Buffer.alloc(bytes - header.length - pixels.length - end.length - 12)),
    pixels,
    end,
  ]);
}
export async function makePage(s, count, size) {
  const name = "gallery-" + count + "-" + size;
  const dir = NodePath.join(s.project, name, "source");
  await NodeFSP.mkdir(dir, { recursive: true });
  const image = png(size);
  let html =
    "<style>body{font:20px system-ui}img{margin:4px;width:100px;height:80px}</style><p>Gallery</p>";
  for (let i = 0; i < count; i++) {
    await NodeFSP.writeFile(NodePath.join(dir, i + ".png"), image);
    html += '<img data-src="' + i + '.png">';
  }
  await NodeFSP.writeFile(NodePath.join(dir, "index.html"), html);
  const m = await s.freeze(name);
  NodeAssert.equal(
    m.entries.filter((e) => e.path.endsWith(".png") && e.size === size).length,
    count,
  );
  return m;
}
async function gallery(s, m, count, mode, { issue, newPage, tally, check, shot, report, note }) {
  const issued = await issue(s, m),
    page = await newPage(s);
  await page.goto(issued.url, { waitUntil: "domcontentloaded" });
  const frame = page.frameLocator("iframe");
  await frame.locator("img").first().waitFor({ state: "attached" });
  const content = page.frames().find((f) => f.url().endsWith("/f/index.html"));
  const cdp = await page.context().newCDPSession(content);
  const rate = 1250000;
  // Only the wrapper and index have loaded. Both must settle before
  // taking the baseline, since releasing the slot precedes the write.
  await check(
    () =>
      (s.byteWrites.get(issued.grant.grantId) ?? 0) >= 2 &&
      s.pendingWrites === 0 &&
      !s.gate.smallOccupied &&
      !s.gate.occupied,
  );

  const before = await tally(s, issued);
  const stats = { rows: [], active: 0, concurrent: 0 };
  s.stats = stats;
  const first = s.seen.length;
  let received = 0;
  const urls = new Set();
  cdp.on("Network.responseReceived", ({ requestId, response }) => {
    if (response.url.endsWith(".png")) urls.add(requestId);
  });
  cdp.on("Network.dataReceived", ({ requestId, dataLength }) => {
    if (urls.has(requestId)) received += dataLength;
  });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: rate,
    uploadThroughput: rate,
  });
  // Diagnostic repeat with bounded buffering. Meter reads from the actual
  // response stream, across the whole page, before handing data to HTTP/2.
  let next = 0;
  if (mode.startsWith("paced"))
    s.pace = async (bytes) => {
      next = Math.max(next, performance.now()) + (1000 * bytes) / rate;
      await NodeTimersPromises.setTimeout(Math.max(0, next - performance.now()));
    };
  const begin = performance.now();
  try {
    stats.blockSecond = count === 1 && mode === "cancel";
    await content.evaluate(() => {
      for (const img of document.images) img.src = img.dataset.src;
    });
    if (mode === "cancel") {
      await check(() => received >= 65536);
      await page.goto("about:blank");
    } else {
      await frame
        .locator("img")
        .first()
        .evaluate(
          async (el) => {
            const images = [...el.ownerDocument.images];
            await Promise.allSettled(images.map((img) => img.decode()));
          },
          undefined,
          { timeout: 120000 },
        );
      const loaded = await frame
        .locator("img")
        .evaluateAll((images) => images.filter((img) => img.naturalWidth).length);
      const failed = s.seen.slice(first).filter((e) => e.status === 429);
      NodeAssert.equal(loaded + failed.length, count);
      await shot(page, "gallery-" + count + "-" + mode);
    }
  } finally {
    await page.close();
    s.pace = null;
    await check(
      () =>
        stats.active === 0 &&
        s.pendingWrites === 0 &&
        !s.gate.occupied &&
        !s.gate.smallOccupied &&
        !s.gate.waiting,
    );
    s.stats = null;
  }
  const rows = s.seen.slice(first).filter((e) => e.resource.endsWith(".png"));
  const rejected = rows.filter((r) => r.status === 429);
  const totals = await tally(s, issued);
  const data = {
    count,
    mode,
    requested: rows.length,
    slot429: rejected.length,
    peakConcurrent: stats.concurrent,
    writerBytes: stats.rows.reduce((n, r) => n + (r.sent ?? 0), 0),
    browserBytes: received,
    edgeBytes: rows.reduce((a, e) => a + e.bytes, 0),
    recordedAssetBytes: totals.bytes - before.bytes,
    ms: Math.round(performance.now() - begin),
    waitTimeouts: stats.rows.filter((r) => !r.admitted && r.waitMs >= 14900).length,
  };
  if (count !== 40) NodeAssert.ok(stats.concurrent <= 3);
  NodeAssert.equal(data.waitTimeouts, 0);
  NodeAssert.equal(data.slot429, 0);
  NodeAssert.equal(data.writerBytes, data.recordedAssetBytes);
  if (count === 1) {
    NodeAssert.ok(received > 0 && data.recordedAssetBytes < MiB);
    NodeAssert.ok(
      data.recordedAssetBytes >= received && data.recordedAssetBytes <= received + 65536,
    );
  }
  if (mode !== "cancel") {
    NodeAssert.equal(data.edgeBytes, data.recordedAssetBytes);
    NodeAssert.equal(data.edgeBytes, received);
    NodeAssert.ok(data.ms >= (0.95 * received * 1000) / rate, "browser throttle inactive");
  }
  await NodeFSP.writeFile(
    NodePath.join(report, "gallery-" + count + "-" + mode + ".json"),
    JSON.stringify({ data, requests: rows, admissions: stats.rows }, null, 2),
  );
  await note("Gallery " + count + " " + mode, data);
}
export async function measurements(s, helpers) {
  const { note } = helpers;
  const run = (m, count, mode) => gallery(s, m, count, mode, helpers);
  await note("Browser throttle");
  await run(await makePage(s, 1, MiB), 1, "cancel");
  for (const n of [6, 12, 24, 40]) {
    const m = await makePage(s, n, n === 40 ? 128 * 1024 : 3 * MiB);
    await run(m, n, "browser");
    if (n === 12) for (let trial = 1; trial <= 3; trial++) await run(m, n, "paced-" + trial);
    if (n === 24) await run(m, n, "paced-1");
    if (n === 24 || n === 40) await run(m, n, "cancel");
  }
}

export async function supervise(script, report, check) {
  let child, dir, deadline, escalation, chromePid;
  let exited = false,
    forced = false;
  // oxlint-disable-next-line studio/no-global-process-runtime -- The standalone supervisor runs before the isolated Effect runtime.
  const platform = NodeOS.platform();
  if (platform === "win32")
    throw new Error(
      "The share link runner requires POSIX process groups and cannot run on Windows.",
    );
  const liveChild = () =>
    Number.isSafeInteger(child?.pid) &&
    child.pid > 1 &&
    !exited &&
    child.exitCode === null &&
    child.signalCode === null;
  function signalRunner(signal) {
    if (!liveChild()) return;
    if (signal === "SIGKILL") {
      forced = true;
      if (chromePid) stopBrowser();
    }
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (!["ESRCH", "EPERM"].includes(error.code))
        console.error("Could not signal link runner group", signal, error.message);
    }
  }
  // Playwright detaches Chrome separately. A closed debugging pipe tells it
  // to exit, but wait for that exit before deleting its profile.
  async function chromeExited() {
    if (!chromePid) return true;
    try {
      process.kill(chromePid, 0);
      if (platform !== "linux") return false;
      const stat = await NodeFSP.readFile("/proc/" + chromePid + "/stat", "utf8");
      return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z");
    } catch (error) {
      if (["ESRCH", "ENOENT", "EPERM"].includes(error.code)) return true;
      throw error;
    }
  }
  function stopBrowser() {
    // Chrome runs in its own group. Only stop the reported browser
    // if its profile still identifies this particular temporary home.
    const profile = "--user-data-dir=" + NodePath.join(dir, "tmp") + NodePath.sep;
    try {
      const args =
        platform === "linux"
          ? NodeFS.readFileSync("/proc/" + chromePid + "/cmdline", "utf8").split("\0")
          : platform === "darwin"
            ? NodeChildProcess.execFileSync("ps", ["-p", String(chromePid), "-o", "command="], {
                encoding: "utf8",
              })
                .trim()
                .split(" ")
            : [];
      if (args.some((arg) => arg.startsWith(profile))) process.kill(chromePid, "SIGKILL");
    } catch {
      // The browser may have exited already. Without a match, never signal it.
    }
  }
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  function stop() {
    process.exitCode = 1;
    if (!liveChild() || escalation) return;
    signalRunner("SIGTERM");
    escalation = setTimeout(() => signalRunner("SIGKILL"), 5000);
  }
  for (const signal of signals) process.on(signal, stop);
  try {
    const parentTmp = await NodeFSP.realpath(NodeOS.tmpdir());
    dir = await NodeFSP.mkdtemp(NodePath.join(parentTmp, "persi-links-"));
    const tmp = NodePath.join(dir, "tmp");
    await NodeFSP.mkdir(tmp, { mode: 0o700 });
    const nonce = NodeCrypto.randomBytes(24).toString("hex");
    await NodeFSP.writeFile(NodePath.join(dir, ".child"), nonce, { flag: "wx", mode: 0o600 });
    if (process.exitCode) throw new Error("Interrupted during setup");
    child = NodeChildProcess.spawn(
      process.execPath,
      ["--experimental-strip-types", "--expose-gc", script, report, dir],
      {
        detached: true,
        stdio: ["ignore", "inherit", "inherit", "ipc"],
        env: {
          PATH: process.env.PATH,
          HOME: dir,
          TMPDIR: tmp,
          TEMP: tmp,
          TMP: tmp,
          PERSI_LINKS_PARENT_TMP: parentTmp,
          PERSI_LINKS_CHILD: nonce,
          GIT_CONFIG_NOSYSTEM: "1",
          PWDEBUG: "0",
          STUDIO_CHROME: process.env.STUDIO_CHROME,
          LANG: "C.UTF-8",
        },
      },
    );
    child.once("exit", () => {
      exited = true;
      clearTimeout(escalation);
      clearTimeout(deadline);
    });
    child.on("message", (message) => {
      if (
        message?.chromePid === null ||
        (Number.isSafeInteger(message?.chromePid) && message.chromePid > 1)
      )
        chromePid = message.chromePid;
    });
    deadline = setTimeout(
      () => {
        console.error("Link checks exceeded 15 minutes.");
        stop();
      },
      15 * 60 * 1000,
    );
    const status = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    process.exitCode ||= status ?? 1;
  } finally {
    clearTimeout(deadline);
    clearTimeout(escalation);
    child = undefined;
    if (dir) {
      try {
        await check(chromeExited, 5000);
        if (forced && chromePid) {
          // The network service can flush its cache after the browser exits.
          // Observe the detached group without signalling any of its helpers.
          await check(
            () =>
              !NodeChildProcess.execFileSync("ps", ["-A", "-o", "pgid=,stat="], {
                encoding: "utf8",
                timeout: 2000,
              })
                .trim()
                .split("\n")
                .some((line) => {
                  const [group, status] = line.trim().split(/\s+/);
                  return Number(group) === chromePid && !status.startsWith("Z");
                }),
            5000,
          );
        }
        await NodeFSP.rm(dir, { recursive: true, force: true, maxRetries: 3 });
      } catch (error) {
        process.exitCode = 1;
        console.error("Link checks left a temporary home at", dir, error.message);
      }
    }
    for (const signal of signals) process.off(signal, stop);
  }
}

export async function checkRedaction(s, events, report) {
  const values = s.privateValues;
  for (const { passcode } of s.grants) {
    if (!passcode) continue;
    values.add(passcode);
    values.add(passcode.replaceAll("-", " "));
    values.add(passcode.replaceAll("-", "+"));
  }
  const token = /^[a-f0-9]{32}\.([a-f0-9]{64})$/;
  const unlock = /^\d{13}\.([a-f0-9]{64})$/;
  const captured = [...values];
  NodeAssert.ok(
    captured.some((v) => token.test(v) && !v.startsWith("0".repeat(32) + ".")),
    "missing link token",
  );
  NodeAssert.ok(
    captured.some((v) => unlock.test(v)),
    "missing unlock value",
  );
  NodeAssert.ok(
    s.grants.some((g) => g.passcode && values.has(g.passcode)),
    "missing passcode",
  );
  NodeAssert.ok(values.has(s.visitor), "missing visitor IP");
  for (const value of captured) {
    const signed = token.exec(value) ?? unlock.exec(value);
    if (signed) values.add(signed[1]);
  }
  function scan(label, text) {
    NodeAssert.ok(
      ![...values].some((value) => text.includes(value)) &&
        !/(?:[a-f0-9]{32}|[0-9]{13})\.[a-f0-9]{64}/.test(text),
      "private data in " + label,
    );
  }
  scan("events", JSON.stringify(events));
  const files = (await NodeFSP.readdir(report, { recursive: true, withFileTypes: true })).filter(
    (entry) => entry.isFile() && entry.name.endsWith(".json"),
  );
  for (const file of files) {
    scan(file.name, await NodeFSP.readFile(NodePath.join(file.parentPath, file.name), "utf8"));
  }
  return files.length;
}
