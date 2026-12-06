/**
 * Which clicks in a cloud console delete, shut down or close a project,
 * account, billing account, organization, domain or OAuth app (1679). On
 * December 6, 2026 an agent shut down the owner's Google Cloud project as
 * "cleanup"; `chrome_click` now holds such a click for the person's answer.
 *
 * Deliberately narrow: only known console hosts, only those resources. Every
 * other delete (a server, an API key, a DNS record, a member) passes with no
 * card. Extend the host list and the words here, nowhere else.
 */

export interface DestructiveCloudClick {
  /** The console's vendor, e.g. "Google Cloud". */
  readonly provider: string;
  readonly host: string;
  /** What the click does, e.g. "Shut down project" or "Delete OAuth client". */
  readonly action: string;
  /** One approval covers this: the host and the kind of resource. */
  readonly key: string;
}

/** A host matches an entry when it is that name or ends with "." plus it. */
const CONSOLES: ReadonlyArray<readonly [provider: string, hosts: ReadonlyArray<string>]> = [
  [
    "Google Cloud",
    ["console.cloud.google.com", "console.firebase.google.com", "console.developers.google.com"],
  ],
  ["Cloudflare", ["dash.cloudflare.com"]],
  ["Hetzner", ["console.hetzner.cloud", "console.hetzner.com", "accounts.hetzner.com"]],
  ["AWS", ["console.aws.amazon.com"]],
  ["Azure", ["portal.azure.com"]],
  ["Apple", ["developer.apple.com", "appstoreconnect.apple.com"]],
  ["Clerk", ["dashboard.clerk.com"]],
  ["Vercel", ["vercel.com"]],
  ["Netlify", ["app.netlify.com"]],
  ["Supabase", ["supabase.com"]],
  ["DigitalOcean", ["cloud.digitalocean.com"]],
  ["Stripe", ["dashboard.stripe.com"]],
  ["GitHub", ["github.com"]],
];

const VERBS: ReadonlyArray<readonly [base: string, pattern: string]> = [
  ["Shut down", "shut(?:ting)? ?down"],
  ["Delete", "delet(?:e|ing)"],
  ["Remove", "remov(?:e|ing)"],
  ["Close", "clos(?:e|ing)"],
  ["Destroy", "destroy(?:ing)?"],
  ["Terminate", "terminat(?:e|ing)"],
];

/** Longest first, so "billing account" wins over "account". */
const RESOURCES: ReadonlyArray<readonly [name: string, pattern: string]> = [
  ["billing account", "billing accounts?"],
  ["OAuth client", "oauth (?:2\\.0 )?clients?(?: ids?)?"],
  ["OAuth app", "oauth (?:2\\.0 )?app(?:lication)?s?"],
  ["organization", "organi[sz]ations?"],
  ["application", "applications?"],
  ["project", "projects?"],
  ["account", "accounts?"],
  ["domain", "domains?"],
  ["zone", "zones?"],
  ["site", "sites?"],
  ["team", "teams?"],
  ["app", "apps?"],
];

/** Words that may not stand between the verb and the resource: "Remove member from account". */
const NOT_BETWEEN =
  "from|to|of|in|on|for|with|by|at|service|member|members|user|users|key|keys|access|and|or";
/** A word right after the resource that makes it a part of one: "Delete project member". */
const NOT_AFTER =
  "member|members|key|keys|token|tokens|role|roles|user|users|invite|invites|invitation|invitations|label|labels|tag|tags|secret|secrets|variable|variables|webhook|webhooks|alias|aliases|record|records|rule|rules|setting|settings|panel|dialog|menu|details|list|tab|window|filter|filters|name|logo|icon|image|id";

const PHRASES: ReadonlyArray<{
  readonly verb: string;
  readonly resource: string;
  readonly pattern: RegExp;
}> = VERBS.flatMap(([verb, verbPattern]) =>
  RESOURCES.map(([resource, resourcePattern]) => ({
    verb,
    resource,
    pattern: new RegExp(
      `(?:^| )${verbPattern} (?:(?!(?:${NOT_BETWEEN}) )[a-z0-9.'-]+ ){0,2}${resourcePattern}(?! (?:${NOT_AFTER})(?: |$))(?: |$)`,
    ),
  })),
);

/** A button that only confirms: what it does is read from the dialog that holds it. */
const BARE_CONFIRM =
  /^(?:delete|remove|destroy|terminate|shut ?down|confirm|yes|ok|continue|proceed|i understand)(?: (?:permanently|anyway|forever|now))?$/;

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9.'-]+/g, " ")
    .replace(/\.(?= |$)/g, "")
    .trim();

const consoleOf = (url: string): { provider: string; host: string } | null => {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    host = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  for (const [provider, hosts] of CONSOLES)
    if (hosts.some((entry) => host === entry || host.endsWith(`.${entry}`)))
      return { provider, host };
  return null;
};

/** The earliest guarded phrase in `text`, longest resource first on a tie. */
const phraseIn = (text: string) => {
  let best: { verb: string; resource: string; index: number } | null = null;
  for (const phrase of PHRASES) {
    const match = phrase.pattern.exec(text);
    if (match !== null && (best === null || match.index < best.index))
      best = { verb: phrase.verb, resource: phrase.resource, index: match.index };
  }
  return best;
};

/**
 * Whether clicking the element named `label` on the page at `url` deletes or
 * shuts down a guarded cloud resource. `context` is the text of the dialog
 * that holds the element, or "" when it is not in one.
 */
export function classifyDestructiveCloudClick(input: {
  readonly url: string;
  readonly label: string;
  readonly context?: string | undefined;
}): DestructiveCloudClick | null {
  const site = consoleOf(input.url);
  if (site === null) return null;
  const label = normalize(input.label);
  if (label.length === 0) return null;
  const found =
    phraseIn(label) ??
    (BARE_CONFIRM.test(label) ? phraseIn(normalize(input.context ?? "")) : null) ??
    // The project settings button on Google Cloud is "Shut down", with no noun.
    (site.provider === "Google Cloud" && /^shut ?down(?: |$)/.test(label)
      ? { verb: "Shut down", resource: "project" }
      : null);
  if (found === null) return null;
  return {
    provider: site.provider,
    host: site.host,
    action: `${found.verb} ${found.resource}`,
    key: `${site.host}|${found.resource.toLowerCase()}`,
  };
}

/** What `chrome_click` was asked to click when the guard held it. */
export interface HeldCloudClick extends DestructiveCloudClick {
  /** The element's own name, e.g. "Shut down". */
  readonly label: string;
}

const HELD_MARK = "[held-cloud-click:";

/**
 * The refusal a held click fails with. The machine with the Chrome writes it
 * and the machine with the thread reads it back, so the match rides in the
 * text: an error's message is all that crosses between machines.
 */
export function heldCloudClickMessage(held: HeldCloudClick): string {
  const data: HeldCloudClick = {
    provider: held.provider,
    host: held.host,
    action: held.action,
    key: held.key,
    label: held.label.slice(0, 120),
  };
  // The label is the page's own text: it stays inside the JSON, after the mark,
  // so the first mark in the message is always this one.
  return `This click reads as "${data.action}" on ${data.host}, so it waits for the user's approval. ${HELD_MARK}${JSON.stringify(data)}]`;
}

/** The held click a refusal names, or null when the text is another error. */
export function parseHeldCloudClick(message: string): HeldCloudClick | null {
  const start = message.indexOf(HELD_MARK);
  const end = message.lastIndexOf("}]");
  if (start < 0 || end < start) return null;
  try {
    const data: unknown = JSON.parse(message.slice(start + HELD_MARK.length, end + 1));
    if (typeof data !== "object" || data === null) return null;
    const { provider, host, action, key, label } = data as Record<string, unknown>;
    if (
      typeof provider !== "string" ||
      typeof host !== "string" ||
      typeof action !== "string" ||
      typeof key !== "string" ||
      typeof label !== "string" ||
      key.length === 0
    )
      return null;
    return { provider, host, action, key, label };
  } catch {
    return null;
  }
}
