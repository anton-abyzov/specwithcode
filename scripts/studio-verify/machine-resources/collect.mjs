// Records the running app's machine-resource frames beside independent OS samples (1922).
// Read-only: one stream subscription plus ps, top, vm_stat, df and a kernel tick reader.
// macOS only. Frames carry thread and project titles: keep the output folder private.
//   node collect.mjs --seconds 300 --out <private-dir> --session <session.json> --ws <ws module path>
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";
const run = NodeUtil.promisify(NodeChildProcess.execFile);
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const seconds = Number(arg("seconds", "120"));
const out = arg("out");
const sessionPath = arg("session");
const wsModule = arg("ws");
const detail = arg("detail", "full");
// The folder whose disk the app reports: its data folder. Defaults to the home folder.
const dataDir = arg("data-dir", process.env.HOME);
if (!out || !sessionPath || !wsModule) throw new Error("--out --session --ws are required");
NodeFS.mkdirSync(out, { recursive: true });
const { default: WebSocket } = await import(wsModule);
const { origin, cookie } = JSON.parse(NodeFS.readFileSync(sessionPath, "utf8"));
const env = { ...process.env, LC_ALL: "C" };
const here = new URL(".", import.meta.url).pathname;
const MAX = 64 * 1024 * 1024;

const psAll = async () => {
  const before = Date.now();
  const { stdout } = await run("ps", ["-axo", "pid=,ppid=,uid=,lstart=,time=,rss=,comm="], {
    env,
    maxBuffer: MAX,
  });
  const withChildren = await run("ps", ["-S", "-axo", "pid=,time="], { env, maxBuffer: MAX });
  return { before, after: Date.now(), stdout, withChildren: withChildren.stdout };
};
/** pid -> thread marker. The environment text is read in memory and never written. */
const markers = async () => {
  const { stdout } = await run("ps", ["-axEww", "-o", "pid=,command="], { env, maxBuffer: MAX });
  const found = {};
  for (const line of stdout.split("\n")) {
    const pid = line.trim().match(/^(\d+)\s/)?.[1];
    const marker = line.match(/\sSPECWEAVE_STUDIO_THREAD_ID=(\S+)/)?.[1];
    if (pid && marker) found[pid] = marker;
  }
  return { atMs: Date.now(), markers: found };
};
const topMemory = async () => {
  const before = Date.now();
  const { stdout } = await run("top", ["-l", "1", "-n", "5000", "-stats", "pid,mem"], {
    env,
    maxBuffer: MAX,
  });
  return { before, after: Date.now(), stdout };
};
const vmStat = async () => ({
  atMs: Date.now(),
  stdout: (await run("vm_stat", [], { env })).stdout,
});

const ticket = await (
  await fetch(`${origin}/api/auth/websocket-ticket`, {
    method: "POST",
    headers: { cookie, Origin: origin },
  })
).json();
if (!ticket.ticket) throw new Error(`no websocket ticket: ${JSON.stringify(ticket).slice(0, 200)}`);
const url = new URL("/ws", origin);
url.protocol = "ws:";
url.searchParams.set("wsTicket", ticket.ticket);
url.searchParams.set("orchestrationProtocol", "2");

const frames = NodeFS.createWriteStream(`${out}/frames.jsonl`);
const psLog = NodeFS.createWriteStream(`${out}/ps.jsonl`);
const ticks = NodeChildProcess.spawn("python3", ["-I", `${here}hostticks.py`, "1"], {
  stdio: ["ignore", "pipe", "inherit"],
});
ticks.stdout.pipe(NodeFS.createWriteStream(`${out}/hostticks.jsonl`));
const own = {
  collectorPid: process.pid,
  ticksPid: ticks.pid,
  startedAtMs: Date.now(),
  seconds,
  detail,
};

NodeFS.writeFileSync(`${out}/markers-start.json`, JSON.stringify(await markers()));
NodeFS.writeFileSync(`${out}/vm-start.json`, JSON.stringify(await vmStat()));

const ws = new WebSocket(url, { headers: { Origin: origin } });
await new Promise((resolve, reject) => {
  ws.once("open", resolve);
  ws.once("error", reject);
});
ws.send(
  JSON.stringify({
    _tag: "Request",
    id: "1",
    tag: "server.subscribeMachineResources",
    payload: { detail },
    headers: [],
  }),
);
let count = 0,
  busy = false,
  failure = null;
ws.on("message", (data) => {
  const arrivedAtMs = Date.now();
  for (const item of [JSON.parse(String(data))].flat()) {
    if (String(item.requestId) !== "1") continue;
    if (item._tag === "Exit") failure = JSON.stringify(item.exit).slice(0, 600);
    if (item._tag !== "Chunk") continue;
    ws.send(JSON.stringify({ _tag: "Ack", requestId: "1" }));
    for (const value of item.values ?? []) {
      count += 1;
      frames.write(JSON.stringify({ arrivedAtMs, bytes: Buffer.byteLength(data), value }) + "\n");
    }
    if (busy) continue;
    busy = true;
    psAll()
      .then((sample) =>
        psLog.write(JSON.stringify({ frame: count, arrivedAtMs, ...sample }) + "\n"),
      )
      .finally(() => (busy = false));
  }
});
await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
NodeFS.writeFileSync(`${out}/top-end.json`, JSON.stringify(await topMemory()));
NodeFS.writeFileSync(`${out}/vm-end.json`, JSON.stringify(await vmStat()));
NodeFS.writeFileSync(
  `${out}/df-end.json`,
  JSON.stringify({ atMs: Date.now(), stdout: (await run("df", ["-k", dataDir], { env })).stdout }),
);
NodeFS.writeFileSync(`${out}/markers-end.json`, JSON.stringify(await markers()));
await new Promise((resolve) => setTimeout(resolve, 2500));
ws.close();
ticks.kill();
const usage = process.resourceUsage();
NodeFS.writeFileSync(
  `${out}/run.json`,
  JSON.stringify(
    {
      ...own,
      endedAtMs: Date.now(),
      frames: count,
      failure,
      collectorCpuSeconds: (usage.userCPUTime + usage.systemCPUTime) / 1e6,
    },
    null,
    2,
  ),
);
frames.end();
psLog.end();
console.log(JSON.stringify({ frames: count, failure }));
