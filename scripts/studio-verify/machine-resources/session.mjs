// Exchanges a one-time pairing token (pair.json from `persi pair --json`) for a session
// cookie in session.json, mode 600, in the same private folder.
//   node session.mjs <private-dir>
import * as NodeFS from "node:fs";
const dir = `${process.argv[2].replace(/\/$/, "")}/`;
const pair = JSON.parse(NodeFS.readFileSync(dir + "pair.json", "utf8"));
const origin = pair.origin;
const res = await fetch(`${origin}/api/auth/browser-session`, {
  method: "POST",
  headers: { "content-type": "application/json", Origin: origin },
  body: JSON.stringify({ credential: pair.token }),
});
const body = await res.text();
const cookies = res.headers.getSetCookie().map((c) => c.split(";")[0]);
NodeFS.writeFileSync(dir + "session.json", JSON.stringify({ origin, cookie: cookies.join("; ") }), {
  mode: 0o600,
});
let shown = body;
try {
  const j = JSON.parse(body);
  shown = JSON.stringify(
    Object.fromEntries(
      Object.entries(j).map(([k, v]) => [k, /token|secret|credential/i.test(k) ? "<redacted>" : v]),
    ),
  );
} catch {}
console.log(
  res.status,
  cookies.map((c) => c.split("=")[0]),
  shown.slice(0, 600),
);
