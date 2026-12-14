/**
 * Plain-language metadata for Settings > Integrations > Slack: what each
 * user scope lets agents do, and what a project's `read` and `send` switches
 * need from Slack. The scope list itself lives in contracts
 * (`SLACK_USER_SCOPES`); this file only words it for people.
 *
 * @module slackCapabilities
 */
import {
  SLACK_PROJECT_SERVICES,
  SLACK_USER_SCOPE_NAMES,
  type SlackProjectService,
  type SlackStatus,
  type SlackUserScope,
} from "@specweave-studio/contracts";

export interface SlackScopeInfo {
  readonly scope: SlackUserScope;
  /** What the scope lets agents do, in a person's words. */
  readonly label: string;
  /** Why Persi asks for it, naming the Slack method. */
  readonly reason: string;
  /** The project switch that uses it. */
  readonly service: SlackProjectService;
}

/** One entry per scope in `SLACK_USER_SCOPES`; the test keeps the two in step. */
export const SLACK_SCOPE_INFO: Readonly<Record<SlackUserScope, SlackScopeInfo>> = {
  "search:read": {
    scope: "search:read",
    label: "Search messages",
    reason: "Agents search the messages you can see (search.messages).",
    service: "read",
  },
  "channels:history": {
    scope: "channels:history",
    label: "Read public channels",
    reason: "Agents read public channels and their threads (conversations.history).",
    service: "read",
  },
  "groups:history": {
    scope: "groups:history",
    label: "Read private channels",
    reason: "Agents read private channels you are in, and their threads (conversations.history).",
    service: "read",
  },
  "channels:read": {
    scope: "channels:read",
    label: "Find public channels",
    reason: "Agents find a public channel by its #name (conversations.list).",
    service: "read",
  },
  "groups:read": {
    scope: "groups:read",
    label: "Find private channels",
    reason: "Agents find a private channel you are in by its #name (conversations.list).",
    service: "read",
  },
  "users:read": {
    scope: "users:read",
    label: "Show names",
    reason: "Messages show who wrote them by name (users.info).",
    service: "read",
  },
  "chat:write": {
    scope: "chat:write",
    label: "Send as you, after you approve",
    reason:
      "A message is posted as you only after you press Send on a card with its exact text (chat.postMessage).",
    service: "send",
  },
};

/** The scopes in the order the sign-in asks for them. */
export const SLACK_SCOPE_LIST: ReadonlyArray<SlackScopeInfo> = SLACK_USER_SCOPE_NAMES.map(
  (scope) => SLACK_SCOPE_INFO[scope],
);

export interface SlackServiceInfo {
  readonly id: SlackProjectService;
  /** Beside the switch. */
  readonly label: string;
  /** The switch's name for assistive technology, with `{title}` the project. */
  readonly ariaLabel: string;
}

export const SLACK_SERVICE_INFO: Readonly<Record<SlackProjectService, SlackServiceInfo>> = {
  read: { id: "read", label: "Search and read", ariaLabel: "Slack search and read for {title}" },
  send: {
    id: "send",
    label: "Send with approval",
    ariaLabel: "Slack send with approval for {title}",
  },
};

/** Whether Slack granted a scope; a status with no workspace has granted nothing. */
export const isSlackScopeGranted = (
  status: Pick<SlackStatus, "grantedScopes">,
  scope: SlackUserScope,
): boolean => status.grantedScopes.includes(scope);

/**
 * Whether a project switch can do anything with what Slack granted. Reading
 * works with any read scope (search alone, or channels alone); sending needs
 * `chat:write`.
 */
export function slackServiceGranted(
  status: Pick<SlackStatus, "grantedScopes">,
  service: SlackProjectService,
): boolean {
  return SLACK_SCOPE_LIST.some(
    (info) => info.service === service && isSlackScopeGranted(status, info.scope),
  );
}

/** A project's services after one switch changes, in `SLACK_PROJECT_SERVICES` order. */
export function toggleSlackService(
  current: ReadonlyArray<SlackProjectService>,
  service: SlackProjectService,
  on: boolean,
): SlackProjectService[] {
  const next = new Set(current);
  if (on) next.add(service);
  else next.delete(service);
  return SLACK_PROJECT_SERVICES.filter((entry) => next.has(entry));
}

/** What a project row says its agents may do. */
export function describeSlackAccess(services: ReadonlyArray<SlackProjectService>): string {
  const read = services.includes("read");
  const send = services.includes("send");
  if (read && send) return "Search, read and send with approval";
  if (read) return "Search and read";
  if (send) return "Send with approval only";
  return "No access";
}

/**
 * The workspace address to link to, or `undefined` when it is not an https
 * URL. The address comes from Slack's `auth.test` (or a custom API URL), so a
 * `javascript:` or other scheme is shown as text, never as a link.
 */
export function safeSlackWorkspaceUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether a pasted address looks like Slack's callback: it carries `code=`
 * after a sign-in, or `error=` after a refused one, which the server turns
 * into a message and clears the pending sign-in.
 */
export const isSlackCallbackPaste = (text: string): boolean =>
  /(?:^|[?&#])(?:code|error)=/.test(text.trim());
