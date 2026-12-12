/**
 * Which clicks in a cloud console delete, shut down or close a project,
 * account, billing account, organization, domain or OAuth app (1679). On
 * December 6, 2026 an agent shut down the owner's Google Cloud project as
 * "cleanup"; `chrome_click` now holds such a click for the person's answer,
 * and so do a key press, a typed submit and a script's click on the same control.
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

/** The guarded console a page address belongs to, or null for any other page. */
export const cloudConsoleOf = (url: string): { provider: string; host: string } | null => {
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
  const site = cloudConsoleOf(input.url);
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

/**
 * The same classification as page JavaScript, built from the same tables, for
 * the guard that runs inside a console page (`chrome_evaluate`). An expression
 * whose value is `(url, label, context) => ({ provider, host, action, key }) | null`.
 * A test checks it agrees with {@link classifyDestructiveCloudClick}.
 */
export const DESTRUCTIVE_CLOUD_CLICK_SOURCE: string = String.raw`(() => {
  const consoles = ${JSON.stringify(CONSOLES)};
  const phrases = ${JSON.stringify(PHRASES.map((phrase) => [phrase.verb, phrase.resource, phrase.pattern.source]))}.map(([verb, resource, source]) => ({ verb, resource, pattern: new RegExp(source) }));
  const bareConfirm = new RegExp(${JSON.stringify(BARE_CONFIRM.source)});
  const normalize = (text) => String(text).toLowerCase().replace(/[^a-z0-9.'-]+/g, ' ').replace(/\.(?= |$)/g, '').trim();
  const consoleOf = (url) => {
    let host;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
      host = parsed.hostname.toLowerCase();
    } catch (error) {
      return null;
    }
    for (const [provider, hosts] of consoles)
      if (hosts.some((entry) => host === entry || host.endsWith('.' + entry))) return { provider, host };
    return null;
  };
  const phraseIn = (text) => {
    let best = null;
    for (const phrase of phrases) {
      const match = phrase.pattern.exec(text);
      if (match !== null && (best === null || match.index < best.index))
        best = { verb: phrase.verb, resource: phrase.resource, index: match.index };
    }
    return best;
  };
  return (url, label, context) => {
    const site = consoleOf(url);
    if (site === null) return null;
    const name = normalize(label);
    if (name.length === 0) return null;
    const found =
      phraseIn(name) ??
      (bareConfirm.test(name) ? phraseIn(normalize(context || '')) : null) ??
      (site.provider === 'Google Cloud' && /^shut ?down(?: |$)/.test(name) ? { verb: 'Shut down', resource: 'project' } : null);
    if (found === null) return null;
    return { provider: site.provider, host: site.host, action: found.verb + ' ' + found.resource, key: site.host + '|' + found.resource.toLowerCase() };
  };
})()`;

/** How the agent reached the control: a click (the default), a key press or a script. */
export type HeldCloudVia = "click" | "key" | "script";

/** What `chrome_click`, `chrome_press`, `chrome_type` or `chrome_evaluate` would have pressed when the guard held it. */
export interface HeldCloudClick extends DestructiveCloudClick {
  /** The element's own name, e.g. "Shut down". */
  readonly label: string;
  /** Left out for a click, so a click's refusal reads as it always did. */
  readonly via?: HeldCloudVia | undefined;
}

const HELD_MARK = "[held-cloud-click:";

/** Page text with the mark broken, so only the server's own refusal carries it. */
export const withoutHeldMark = (text: string): string =>
  text.replaceAll(HELD_MARK, "[held-cloud-click :");

const heldLead = (data: HeldCloudClick) =>
  data.via === "key"
    ? `This key press would activate a control that reads as "${data.action}" on ${data.host}, so it waits for the user's approval.`
    : data.via === "script"
      ? `This script clicked a control that reads as "${data.action}" on ${data.host}. The app stopped that click; it waits for the user's approval.`
      : `This click reads as "${data.action}" on ${data.host}, so it waits for the user's approval.`;

/**
 * The refusal a held action fails with. The machine with the Chrome writes it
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
    ...(held.via === undefined || held.via === "click" ? {} : { via: held.via }),
  };
  // The label is the page's own text: it stays inside the JSON, after the mark,
  // so the first mark in the message is always this one.
  return `${heldLead(data)} ${HELD_MARK}${JSON.stringify(data)}]`;
}

/**
 * The held action a refusal names, or null when the text is another error.
 * The action and key must be what the classifier itself gives for that host,
 * so a mark written by a page or a script can only ask about a real action.
 */
export function parseHeldCloudClick(message: string): HeldCloudClick | null {
  const start = message.indexOf(HELD_MARK);
  const end = message.lastIndexOf("}]");
  if (start < 0 || end < start) return null;
  try {
    const data: unknown = JSON.parse(message.slice(start + HELD_MARK.length, end + 1));
    if (typeof data !== "object" || data === null) return null;
    const { provider, host, action, key, label, via } = data as Record<string, unknown>;
    if (
      typeof provider !== "string" ||
      typeof host !== "string" ||
      typeof action !== "string" ||
      typeof key !== "string" ||
      typeof label !== "string" ||
      key.length === 0
    )
      return null;
    const again = classifyDestructiveCloudClick({ url: `https://${host}/`, label: action });
    if (
      again === null ||
      again.provider !== provider ||
      again.host !== host ||
      again.action !== action ||
      again.key !== key
    )
      return null;
    return {
      provider,
      host,
      action,
      key,
      label,
      ...(via === "key" || via === "script" ? { via } : {}),
    };
  } catch {
    return null;
  }
}
