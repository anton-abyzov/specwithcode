/* Two machines and the files on each: this one, and an office machine. */
export const THIS_MAC = "this-mac";
export const OFFICE_MAC = "office-mac";
export const MACHINE_NAMES: Record<string, string> = {
  [THIS_MAC]: "Studio Mac",
  [OFFICE_MAC]: "Office Mac",
};

export const UMB = "/Users/you/Projects/umb";
export const REPORTS = `${UMB}/.specweave/increments/0042-launch/reports`;
export const SUMMARY = `${REPORTS}/summary.md`;
export const PLAN = "/Users/you/notes/plan.md";
export const EDL = `${REPORTS}/scripts/edl.json`;

const summary = "# Launch summary\n\nThe gallery, scripts and posts for the launch.\n";
const plan = "# Plan\n\n1. Record\n2. Cut\n3. Post\n";
const edl = '{\n  "clips": [\n    { "in": 0, "out": 4.2, "file": "b1a_9x16.mp4" }\n  ]\n}\n';

// The summary and plan are on both machines; the cut list only on the office machine.
export const HOST_FILES: Record<string, Map<string, string>> = {
  [THIS_MAC]: new Map([
    [SUMMARY, summary],
    [PLAN, plan],
    [`${REPORTS}/scripts/edit-notes.md`, "# Edit notes\n"],
  ]),
  [OFFICE_MAC]: new Map([
    [SUMMARY, summary],
    [PLAN, plan],
    [EDL, edl],
  ]),
};

// ?offline=1 takes the office machine off the network.
export const OFFLINE = new Set(
  new URLSearchParams(location.search).get("offline") === "1" ? [OFFICE_MAC] : [],
);

/** The names directly in `folder` on a machine, or null when it has no such folder. */
export function listFolder(
  environmentId: string,
  folder: string,
): Array<{ path: string; kind: "file" | "directory" }> | null {
  if (OFFLINE.has(environmentId)) return null;
  const prefix = `${folder.replace(/\/+$/, "")}/`;
  const names = new Map<string, "file" | "directory">();
  for (const path of HOST_FILES[environmentId]?.keys() ?? []) {
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    const slash = rest.indexOf("/");
    names.set(slash < 0 ? rest : rest.slice(0, slash), slash < 0 ? "file" : "directory");
  }
  return names.size > 0 ? [...names].map(([path, kind]) => ({ path, kind })) : null;
}
