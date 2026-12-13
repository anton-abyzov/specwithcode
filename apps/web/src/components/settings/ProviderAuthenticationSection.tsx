import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ProviderAuthRespondInput,
  ProviderAuthResponse,
  ProviderInstanceId,
  ServerProvider,
} from "@specweave-studio/contracts";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { CopyIcon } from "lucide-react";

import { isWebUrl } from "../../browser/webUrl";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { noModelsReason } from "../chat/unlistedCustomModel";
import {
  providerAccountDetails,
  providerSignOutOffer,
  sharedSignOutIsOptional,
  startsFreshSignIn,
} from "./providerAccountDetails.logic";
import { SettingsRow } from "./settingsLayout";
import { RedactedSensitiveText } from "./RedactedSensitiveText";
import { clearChatGptSignIn, noteChatGptSignInStarted } from "./chatGptWelcomeState";

import {
  COPILOT_HOST_UNTOUCHED,
  CopilotSignInHints,
  pickedCopilotHost,
  type CopilotHostChoice,
} from "./CopilotSignInHints";
import { resolveProviderSignInState } from "./providerSignInState.logic";

const ProviderAuthTerminal = lazy(() => import("./ProviderAuthTerminal"));

const API_KEY_METHOD = /api[\s_-]?key/iu;

/** A machine on an older release marks an unanswered check only by its message. */
function isStillChecking(provider: ServerProvider): boolean {
  return (
    provider.probing === true ||
    (provider.driver === "acpRegistry" &&
      provider.message?.startsWith("Checking ACP authentication") === true)
  );
}

/** The account a provider's own sign-in uses, by driver when it always uses one. */
const SIGN_IN_ACCOUNTS: Readonly<Record<string, string>> = {
  antigravity: "Google",
  codex: "ChatGPT",
  claudeAgent: "Claude",
};

/** Antigravity's methods that sign in with a Google account; the others use a credential. */
const ANTIGRAVITY_GOOGLE_METHODS: ReadonlySet<string> = new Set([
  "oauth-personal",
  "oauth-business",
]);

/**
 * "Google" from "Log in with Google.", "Copilot CLI" from "Log in with Copilot CLI";
 * null when the method names no account ("Browser", "Sign in to continue").
 */
export function signInAccountName(
  driver: string,
  method: { readonly name: string } | undefined,
  /** The provider's configured method (`auth.type`), when it names one. */
  authType?: string,
): string | null {
  // An Antigravity API key or Agent Platform account is not a Google sign-in.
  if (driver === "antigravity" && authType && !ANTIGRAVITY_GOOGLE_METHODS.has(authType))
    return null;
  if (Object.hasOwn(SIGN_IN_ACCOUNTS, driver)) return SIGN_IN_ACCOUNTS[driver]!;
  const name = method?.name.trim() ?? "";
  return (
    /\b(?:with|to)\s+(\p{Lu}[\p{L}\p{N}-]*(?:\s+\p{Lu}[\p{L}\p{N}-]*)*)[.!]?$/u.exec(name)?.[1] ??
    null
  );
}

/** "Google" from "Log in with Google", "Gemini API key" from "Use Gemini API key", else the name. */
export function signInMethodShortName(name: string): string {
  const trimmed = name.trim().replace(/[.!]$/u, "");
  const short = trimmed
    .replace(
      /^(?:(?:log\s*in|sign\s*in|login|connect|authenticate)\s+(?:with|using|via)|use)\s+/iu,
      "",
    )
    .trim();
  return short || trimmed;
}

/**
 * The advertised method a signed-in provider runs on: by its saved method id
 * ("vertex-ai"), else by its credential label ("Vertex AI", "Gemini API key
 * (saved in Gemini CLI)"); undefined unless exactly one method matches.
 */
export function activeSignInMethod<M extends { readonly id: string; readonly name: string }>(
  auth: { readonly type?: string | undefined; readonly label?: string | undefined },
  methods: ReadonlyArray<M> | undefined,
): M | undefined {
  if (!methods) return undefined;
  const one = (matches: ReadonlyArray<M>) => (matches.length === 1 ? matches[0] : undefined);
  const byId = auth.type ? one(methods.filter((method) => method.id === auth.type)) : undefined;
  if (byId) return byId;
  const base = signInMethodShortName(auth.label?.replace(/\s*\([^)]*\)\s*$/u, "") ?? "")
    .trim()
    .toLowerCase();
  if (base.length < 3) return undefined;
  return one(methods.filter((method) => signInMethodShortName(method.name).toLowerCase() === base));
}

/** All actions target the provider's environment, even when the browser is on another device. */
export function ProviderAuthenticationSection({
  environmentId,
  environmentLabel,
  instanceId,
  provider,
  readOnly,
  autoStartedFlowId = null,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly provider: ServerProvider;
  readonly readOnly: boolean;
  /** A sign-in this window started from outside this section. */
  readonly autoStartedFlowId?: string | null;
}) {
  const tx = useTx();
  const target = { environmentId, input: { instanceId } };
  const query = useEnvironmentQuery(serverEnvironment.providerAuthState(target));
  const commands = { reportFailure: false, reportDefect: false };
  const start = useAtomCommand(serverEnvironment.startProviderAuth, commands);
  const respond = useAtomCommand(serverEnvironment.respondProviderAuth, commands);
  const complete = useAtomCommand(serverEnvironment.completeProviderAuth, commands);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderAuth, commands);
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, commands);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, commands);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<ServerProvider | "failed" | null>(null);
  const checkId = useRef(0);
  // Only the window that started a sign-in opens its page, and only once.
  const [startedFlowId, setStartedFlowId] = useState<string | null>(null);
  const openedFlowId = useRef<string | null>(null);
  const wasActive = useRef(false);
  const [methodId, setMethodId] = useState("");
  // The method the last sign-in started with, so picking it again is not "another method".
  const [startedMethodId, setStartedMethodId] = useState("");
  const [draft, setDraft] = useState({ id: "", values: {} as Record<string, string> });
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState("");
  const [pending, setPending] = useState(false);
  // A check started from an unchecked account: its flow, once the server named it,
  // and the account it checks. It reads as checking until that flow settles or waits.
  const [accountCheck, setAccountCheck] = useState<{
    readonly flowId: string | null;
    readonly account: string | null;
    /** Its flow's own state arrived at least once. */
    readonly seen: boolean;
  } | null>(null);
  const [hostDraft, setHostDraft] = useState<{
    target: string;
    choice: CopilotHostChoice;
  } | null>(null);
  // A sign-in started while already signed in is an account change; if it
  // fails the provider stays signed in, and that flow's failure still has to
  // show. Kept by flow, so no other flow's failure is taken for it.
  const [accountChangeFlowId, setAccountChangeFlowId] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const terminalQueue = useRef<ProviderAuthRespondInput[]>([]);
  const terminalSending = useRef(false);
  const auth = query.data;
  const signIn = resolveProviderSignInState({ provider, auth, queryError: query.error });
  const { active, signedIn } = signIn;
  const interaction = active ? auth?.interaction : undefined;
  const deviceCode = active
    ? interaction?.type === "deviceCode"
      ? interaction
      : interaction?.type === "terminal"
        ? interaction.deviceCode
        : undefined
    : undefined;
  const deviceCodeKey = deviceCode
    ? `${environmentId}:${instanceId}:${auth?.flowId}:${deviceCode.userCode}`
    : "";
  const isDiscovering =
    provider.driver === "acpRegistry" &&
    !active &&
    !signedIn &&
    !query.error &&
    auth?.methods === undefined;
  const needsExternalSetup =
    !active &&
    !signedIn &&
    // A refused account has its own actions even when no method is listed.
    signIn.kind !== "refused" &&
    (provider.setup?.canAuthenticate === false ||
      // A failed attempt lists no methods either, and still needs its action.
      (provider.driver === "acpRegistry" &&
        auth?.methods?.length === 0 &&
        auth.phase !== "failed"));
  const accountDescription = active
    ? auth?.phase === "starting"
      ? "Starting sign-in…"
      : auth?.phase === "verifying"
        ? "Checking your account…"
        : deviceCode
          ? `Finish signing in to ${environmentLabel} in your browser.`
          : interaction?.type === "terminal"
            ? "Complete sign-in in the terminal below."
            : interaction?.type === "credentials"
              ? "Enter your credentials below."
              : "Finish signing in in your browser."
    : signedIn
      ? // Which credential runs it (Vertex AI, a saved API key) is said, never left to guess.
        provider.auth.label?.trim()
        ? `Signed in with ${provider.auth.label.trim()}.`
        : "Signed in."
      : // What could not be read, or is not there, is said before anything about sign-in methods.
        signIn.kind === "unknown"
        ? tx("Could not read the sign-in state on {environmentLabel}.", { environmentLabel })
        : !signIn.installed
          ? tx("Not installed on {environmentLabel} yet.", { environmentLabel })
          : isDiscovering
            ? "Discovering sign-in methods…"
            : signIn.kind === "refused"
              ? signIn.refusal === "project_suspended"
                ? tx(
                    "Google Cloud refused the Vertex AI project {project} on {environmentLabel}: it is suspended.",
                    {
                      project: provider.auth.suspendedProject ?? tx("in use"),
                      environmentLabel,
                    },
                  )
                : tx(
                    "Installed on {environmentLabel}. Google refused this account for Gemini CLI.",
                    {
                      environmentLabel,
                    },
                  )
              : needsExternalSetup
                ? "No in-app sign-in advertised. Follow the provider's docs to finish setup."
                : signIn.kind === "failed" || signIn.signedOut
                  ? tx("Installed on {environmentLabel}. Not signed in yet.", { environmentLabel })
                  : tx("Installed on {environmentLabel}. Sign-in not verified yet.", {
                      environmentLabel,
                    });
  // An earlier failure says nothing once the provider verified a sign-in,
  // unless it is the failure of the account change just tried from here.
  const statusMessage =
    signIn.refusal === "personal_account_unsupported"
      ? tx(
          "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.",
        )
      : (signIn.failureMessage ??
        (signedIn &&
        auth?.phase === "failed" &&
        accountChangeFlowId !== null &&
        auth.flowId === accountChangeFlowId
          ? auth.message
          : null));
  const noModels = !active && signIn.kind !== "failed" ? noModelsReason(provider) : null;
  const disabled = readOnly || pending || query.error !== null || isDiscovering;
  const hostTarget = JSON.stringify([environmentId, instanceId, signedIn]);
  const copilotHost = hostDraft?.target === hostTarget ? hostDraft.choice : COPILOT_HOST_UNTOUCHED;
  const showCopilotHost =
    auth?.copilotCanSelectHost === true &&
    auth.copilotExistingSignIns !== undefined &&
    !readOnly &&
    !active &&
    !needsExternalSetup &&
    signIn.installed &&
    provider.enabled &&
    query.error === null;
  const host = showCopilotHost ? pickedCopilotHost(copilotHost) : undefined;
  // A refused account can still use the provider with a key, never the refused login again.
  // Only a method that names an API key: other credential methods read an
  // environment variable and would start the same refused session again.
  const apiKeyMethod =
    signIn.kind === "refused"
      ? auth?.methods?.find(
          (method) =>
            method.type === "credentials" && API_KEY_METHOD.test(`${method.id} ${method.name}`),
        )
      : undefined;
  // Another method picked in the list (a licensed Google account, Vertex AI) still signs in.
  const pickedOtherMethod =
    signIn.kind === "refused" &&
    methodId !== "" &&
    methodId !== startedMethodId &&
    methodId !== apiKeyMethod?.id &&
    auth?.methods?.some((method) => method.id === methodId) === true;
  // Installed with an account nobody has checked yet: the sign-in may already
  // work, so the button checks it instead of promising a sign-in page.
  // A picked credentials method or Copilot host asks for something, so it stays Sign in.
  const pickedMethod = auth?.methods?.find((method) => method.id === methodId);
  const unchecked =
    signIn.kind === "installed" &&
    !signIn.signedOut &&
    signIn.retryable &&
    auth?.phase !== "failed" &&
    auth?.phase !== "cancelled" &&
    pickedMethod?.type !== "credentials" &&
    !host;
  // The method the signed-in credential uses, so the list and the button can name it.
  const activeMethod = signedIn ? activeSignInMethod(provider.auth, auth?.methods) : undefined;
  const pickedShortName = pickedMethod ? signInMethodShortName(pickedMethod.name) : null;
  const details = providerAccountDetails({
    provider,
    signedIn: signedIn && !active,
    activeMethod,
    refusal: signIn.refusal,
  });
  const signOutOffer = active
    ? ({ kind: "none" } as const)
    : providerSignOutOffer({ provider, signedIn, refusal: signIn.refusal });
  const fresh = startsFreshSignIn({
    provider,
    signedIn,
    pickedMethodId: pickedMethod?.id,
    activeMethodId: activeMethod?.id,
  });
  // A provider that cannot start a fresh choice may sign in with the credential it has.
  const mayReuseCredential =
    signedIn && !pickedMethod && provider.auth.signOut !== undefined && !fresh;
  const providerName = provider.displayName ?? provider.driver;
  // A picked method is named as picked; the driver's own account only names the default.
  const accountName = !unchecked
    ? null
    : pickedMethod
      ? /^(?:log|sign)\s*in\b/iu.test(pickedShortName ?? "")
        ? null
        : pickedShortName
      : signInAccountName(provider.driver, auth?.methods?.[0], provider.auth.type);
  // The runtime can take a while to start (Antigravity on Windows took about 16 s)
  // and may sign in with no page at all, so the whole wait reads as checking.
  const checkFlowPhase =
    accountCheck?.flowId == null
      ? undefined
      : auth?.flowId === accountCheck.flowId
        ? auth.phase
        : // Started, and its first state has not arrived yet.
          !accountCheck.seen && (auth?.phase === undefined || auth.phase === "idle")
          ? "starting"
          : undefined;
  const checkingAccount =
    accountCheck !== null &&
    !signedIn &&
    query.error === null &&
    (pending || checkFlowPhase === "starting" || checkFlowPhase === "verifying");
  const showsStartButton =
    !active &&
    !needsExternalSetup &&
    // An unreadable sign-in state shows its error and Check status, not a dead Sign in.
    query.error === null &&
    provider.setup?.canAuthenticate !== false &&
    !(signIn.kind === "refused" && !pickedOtherMethod);
  // What the start button does and on which machine, whenever there is a method to choose
  // or an account to change. It never names a project or says a sign-in worked.
  const signInTarget =
    !showsStartButton ||
    checkingAccount ||
    (!signedIn && (auth?.methods?.length ?? 0) < 2) ||
    // Check again answers a failure only an install or update can fix, so no sign-in is promised.
    (!signedIn && signIn.kind !== "refused" && !signIn.retryable)
      ? null
      : unchecked
        ? pickedMethod
          ? tx("Checks the {method} sign-in for {provider} on {environmentLabel}.", {
              method: pickedMethod.name,
              provider: providerName,
              environmentLabel,
            })
          : tx("Checks whether {provider} is already signed in on {environmentLabel}.", {
              provider: providerName,
              environmentLabel,
            })
        : pickedMethod
          ? tx("Starts {method} sign-in for {provider} on {environmentLabel}.", {
              method: pickedMethod.name,
              provider: providerName,
              environmentLabel,
            })
          : signedIn && (auth?.methods?.length ?? 0) > 1
            ? mayReuseCredential
              ? tx(
                  "Change account starts {provider}'s default sign-in on {environmentLabel}, which may use the credential it already has. Pick a method to choose another.",
                  { provider: providerName, environmentLabel },
                )
              : tx(
                  "Change account starts {provider}'s default sign-in on {environmentLabel}. Pick a method to choose another.",
                  { provider: providerName, environmentLabel },
                )
            : signedIn
              ? mayReuseCredential
                ? tx(
                    "Change account starts {provider}'s sign-in on {environmentLabel}, which may use the credential it already has.",
                    { provider: providerName, environmentLabel },
                  )
                : tx("Change account starts {provider}'s sign-in on {environmentLabel}.", {
                    provider: providerName,
                    environmentLabel,
                  })
              : tx("Uses {provider}'s default sign-in method on {environmentLabel}.", {
                  provider: providerName,
                  environmentLabel,
                });
  const draftId = `${auth?.flowId ?? ""}:${interaction?.id ?? ""}`;
  const values = draft.id === draftId ? draft.values : {};
  // A completed, cancelled or expired flow must not expose a stale sign-in link.
  const url = active
    ? (deviceCode?.url ??
      (interaction?.type === "browser" ? interaction.url : auth?.authorizationUrl))
    : undefined;

  async function checkStatus() {
    const id = ++checkId.current;
    setChecking(true);
    // Check status always reads the state again, so no check is left waiting on a lost flow.
    if (!active) setAccountCheck(null);
    setCheckResult(null);
    // A sign-in state that failed to load is asked for again too, so Check
    // status is never a click that changes nothing.
    if (query.error !== null) query.refresh();
    const result = await refreshProviders({
      environmentId,
      input: { instanceId, fresh: true },
    }).catch(() => null);
    // A newer check answers for this one.
    if (checkId.current !== id) return;
    const checked =
      result?._tag === "Success"
        ? result.value.providers.find((candidate) => candidate.instanceId === instanceId)
        : undefined;
    setCheckResult(checked ?? "failed");
    setChecking(false);
  }

  // The check is over once its flow settles or waits for the person.
  // A flow that disappears (restart, reconnect, sign-out) ends it too.
  useEffect(() => {
    if (accountCheck !== null && signedIn) setAccountCheck(null);
    else if (accountCheck?.flowId == null) return;
    else if (auth?.flowId !== accountCheck.flowId) {
      if (accountCheck.seen) setAccountCheck(null);
    } else if (auth.phase !== "starting" && auth.phase !== "verifying") setAccountCheck(null);
    else if (!accountCheck.seen) setAccountCheck({ ...accountCheck, seen: true });
  }, [accountCheck, auth?.flowId, auth?.phase, signedIn]);

  // A sign-in that ended in any way may still have been saved, so read the status again.
  useEffect(() => {
    // A lost connection does not end a sign-in.
    if (query.error) return;
    if (wasActive.current && !active) void checkStatus();
    else if (!wasActive.current && active) setCheckResult(null);
    wasActive.current = active;
  }, [active, query.error]);

  // The desktop app can open the page without a click; a browser would block it.
  useEffect(() => {
    const flowId = auth?.flowId;
    if (!window.desktopBridge || readOnly || !deviceCode?.url || !flowId) return;
    if (startedFlowId !== flowId && autoStartedFlowId !== flowId) return;
    if (openedFlowId.current === flowId) return;
    openedFlowId.current = flowId;
    void openBrowser();
  }, [auth?.flowId, deviceCode?.url, startedFlowId, autoStartedFlowId, readOnly]);

  async function run(command: () => Promise<AtomCommandResult<unknown, unknown>>) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    let succeeded = false;
    try {
      const result = await command();
      if (result._tag === "Success") succeeded = true;
      else if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        setError(
          failure instanceof Error ? failure.message : "Provider sign-in failed. Try again.",
        );
      }
    } catch {
      setError("Provider sign-in failed. Try again.");
    }
    pendingRef.current = false;
    setPending(false);
    return succeeded;
  }

  async function send(response: ProviderAuthResponse) {
    if (!auth?.flowId || !interaction) return false;
    return run(() =>
      respond({
        environmentId,
        input: { instanceId, flowId: auth.flowId!, interactionId: interaction.id, response },
      }),
    );
  }

  async function openBrowser() {
    if (!url || readOnly) return;
    // Checked here too: the consent path below assigns the URL to a tab directly.
    if (!isWebUrl(url)) {
      setError("This sign-in link is not a web address, so it was not opened.");
      return;
    }
    const requiresConsent = interaction?.type === "browser" && interaction.requiresConsent;
    // Browsers block tabs opened after an await, so the web build reserves one
    // while the environment records consent.
    const pending = requiresConsent && !window.desktopBridge ? window.open("", "_blank") : null;
    if (pending) pending.opener = null;
    try {
      // Consent is checked on the environment before opening a provider URL locally.
      if (requiresConsent && !(await send({ type: "browser", action: "accept" }))) {
        pending?.close();
        return;
      }
      if (pending) pending.location.href = url;
      else await ensureLocalApi().shell.openExternal(url);
      setError(null);
    } catch {
      pending?.close();
      setError("Could not open the sign-in page. Copy the link and open it in your browser.");
    }
  }

  function startSignIn() {
    noteChatGptSignInStarted(environmentId, instanceId);
    const check = unchecked ? { account: accountName } : null;
    setAccountCheck(check ? { flowId: null, seen: false, ...check } : null);
    setStartedMethodId(methodId);
    const changesAccount = signedIn;
    setAccountChangeFlowId(null);
    void run(async () => {
      const result = await start({
        environmentId,
        input: {
          instanceId,
          ...(methodId && auth?.methods?.some((method) => method.id === methodId)
            ? { methodId }
            : {}),
          ...(host ? { host } : {}),
          ...(fresh ? { fresh } : {}),
        },
      });
      if (result._tag === "Success") {
        const flowId =
          (result.value as { readonly flowId?: string | null } | undefined)?.flowId ?? null;
        setStartedFlowId(flowId);
        if (changesAccount) setAccountChangeFlowId(flowId);
        if (check) setAccountCheck(flowId ? { flowId, seen: false, ...check } : null);
      } else if (check) setAccountCheck(null);
      return result;
    });
  }

  async function signOut() {
    const confirmDialog = ensureLocalApi().dialogs.confirm;
    const warning = provider.auth.sharedCredentialWarning;
    const optional = sharedSignOutIsOptional(provider);
    const confirmed = await confirmDialog(
      `Sign out of ${providerName} on ${environmentLabel}? This stops running threads that share this sign-in. Thread history is kept.${warning && !optional ? ` ${warning}` : ""}`,
    );
    if (!confirmed) return;
    // Clearing a login other tools share is asked for separately, and never the default.
    const clearShared =
      optional && warning
        ? await confirmDialog(`Also clear the shared sign-in? ${warning}`)
        : false;
    void run(() =>
      logout({ environmentId, input: { instanceId, ...(clearShared ? { clearShared } : {}) } }),
    );
  }

  /** Focuses this instance's Vertex AI project field, or says where it is. */
  function switchProject() {
    const field =
      typeof document === "undefined"
        ? null
        : document.getElementById(
            `provider-instance-${instanceId}-environment-GOOGLE_CLOUD_PROJECT`,
          );
    if (field) {
      field.scrollIntoView({ block: "center" });
      field.focus();
      return;
    }
    setError("Change Vertex AI project in Settings > Providers, on this provider's card.");
  }

  function updateDraft(name: string, value: string) {
    setDraft({ id: draftId, values: { ...values, [name]: value } });
  }

  return (
    <SettingsRow
      title="Account"
      description={
        signedIn && !active && provider.auth.email?.trim() ? (
          <span>
            {renderRich(tx("Signed in as {redactedSensitiveText}"), {
              redactedSensitiveText: (
                <RedactedSensitiveText
                  key={provider.auth.email}
                  value={provider.auth.email}
                  ariaLabel="Toggle account email visibility"
                  revealTooltip="Click to reveal email"
                  hideTooltip="Click to hide email"
                  className="max-w-full truncate"
                />
              ),
            })}
          </span>
        ) : signedIn && !active && provider.auth.login?.trim() ? (
          <span role="status">
            {renderRich(tx("Signed in as {value}"), { value: provider.auth.login.trim() })}
          </span>
        ) : (
          <span role="status">
            {checkingAccount
              ? accountCheck.account
                ? tx("Checking your {account} sign-in on {environmentLabel}…", {
                    account: accountCheck.account,
                    environmentLabel,
                  })
                : tx("Checking the sign-in on {environmentLabel}…", { environmentLabel })
              : accountDescription}
          </span>
        )
      }
      status={
        statusMessage || noModels || checkResult ? (
          <div role="status" className="[overflow-wrap:anywhere]">
            {statusMessage ? <p>{statusMessage}</p> : null}
            {noModels ? <p>{noModels}</p> : null}
            {checkResult ? (
              <p data-sign-in-check>
                {checkResult === "failed"
                  ? tx("Could not check the sign-in. Try again.")
                  : !checkResult.installed
                    ? tx("Not installed on {environmentLabel} yet.", { environmentLabel })
                    : isStillChecking(checkResult)
                      ? tx("The check did not finish. Try again in a moment.")
                      : checkResult.auth.status === "authenticated"
                        ? tx("Checked: signed in.")
                        : checkResult.auth.refusal
                          ? tx("Checked: sign-in failed.")
                          : checkResult.auth.status === "unauthenticated"
                            ? tx("Checked: not signed in yet.")
                            : tx("Checked: sign-in could not be verified.")}
                {checkResult !== "failed" &&
                checkResult.status !== "ready" &&
                checkResult.auth.refusal !== "personal_account_unsupported" &&
                checkResult.message &&
                checkResult.message !== statusMessage
                  ? ` ${checkResult.message}`
                  : null}
              </p>
            ) : null}
          </div>
        ) : undefined
      }
      control={
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {!active && (auth?.methods?.length ?? 0) > 1 ? (
            <Select
              value={auth?.methods?.some((method) => method.id === methodId) ? methodId : ""}
              disabled={disabled}
              onValueChange={(value) => setMethodId(value ?? "")}
            >
              <SelectTrigger size="sm" aria-label={tx("Sign-in method")} className="w-44">
                <SelectValue>
                  {pickedMethod
                    ? pickedMethod.id === activeMethod?.id
                      ? tx("{method} (current)", { method: pickedMethod.name })
                      : pickedMethod.name
                    : tx("Provider's default method")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{tx("Provider's default method")}</SelectItem>
                {auth?.methods?.map((method) => (
                  <SelectItem key={method.id} value={method.id}>
                    {method.id === activeMethod?.id
                      ? tx("{method} (current)", { method: method.name })
                      : method.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          {url ? (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => void openBrowser()}
              >
                {tx("Open browser")}
              </Button>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      aria-label={tx("Copy sign-in link")}
                      size="icon-sm"
                      variant="ghost-muted"
                      disabled={disabled}
                      onClick={() => {
                        // The same guard as Open: no copy and no consent for a non-web link.
                        if (!isWebUrl(url)) {
                          setError("This sign-in link is not a web address, so it was not copied.");
                          return;
                        }
                        // Copy inside the click so the clipboard keeps the user
                        // activation; the link only works once consent is recorded.
                        const copied = writeTextToClipboard(url, "Provider sign-in link");
                        void (async () => {
                          await copied;
                          if (interaction?.type === "browser" && interaction.requiresConsent)
                            await send({ type: "browser", action: "accept" });
                        })().catch(() => setError("Could not copy the sign-in link."));
                      }}
                    >
                      <CopyIcon />
                    </Button>
                  }
                />
                <TooltipPopup>{tx("Copy sign-in link")}</TooltipPopup>
              </Tooltip>
            </>
          ) : null}
          <>
            {needsExternalSetup && provider.setup?.documentationUrl ? (
              <Button
                size="sm"
                variant="outline"
                render={
                  <a href={provider.setup.documentationUrl} target="_blank" rel="noreferrer" />
                }
              >
                {tx("Open docs")}
              </Button>
            ) : active && auth?.flowId ? (
              <Button
                size="sm"
                variant="outline"
                aria-label={tx("Cancel sign-in")}
                disabled={disabled}
                onClick={() => {
                  clearChatGptSignIn(environmentId, instanceId);
                  void run(() =>
                    cancel({ environmentId, input: { instanceId, flowId: auth.flowId! } }),
                  );
                }}
              >
                {tx("Cancel")}
              </Button>
            ) : signIn.kind === "refused" && !pickedOtherMethod ? (
              <>
                {signIn.refusal === "project_suspended" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={readOnly}
                    onClick={() => switchProject()}
                  >
                    {tx("Switch project")}
                  </Button>
                ) : null}
                {apiKeyMethod ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={disabled || !provider.enabled || !provider.installed || !auth}
                    onClick={() => {
                      setMethodId(apiKeyMethod.id);
                      void run(() =>
                        start({ environmentId, input: { instanceId, methodId: apiKeyMethod.id } }),
                      );
                    }}
                  >
                    {tx("Use an API key")}
                  </Button>
                ) : null}
              </>
            ) : showsStartButton ? (
              <Button
                size="sm"
                variant="outline"
                disabled={
                  disabled ||
                  checkingAccount ||
                  !provider.enabled ||
                  !provider.installed ||
                  !auth ||
                  host === null
                }
                aria-busy={checkingAccount || undefined}
                onClick={() => {
                  const warning = fresh ? provider.auth.freshSignInWarning : undefined;
                  if (warning) {
                    void ensureLocalApi()
                      .dialogs.confirm(`${warning} Continue?`)
                      .then((confirmed) => {
                        if (confirmed) startSignIn();
                      });
                    return;
                  }
                  startSignIn();
                }}
              >
                {checkingAccount
                  ? tx("Checking…")
                  : signedIn
                    ? pickedShortName
                      ? pickedMethod?.id === activeMethod?.id
                        ? tx("Sign in again with {method}", { method: pickedShortName })
                        : tx("Switch to {method}", { method: pickedShortName })
                      : tx("Change account")
                    : signIn.kind === "refused"
                      ? pickedShortName
                        ? tx("Sign in with {method}", { method: pickedShortName })
                        : tx("Sign in")
                      : !signIn.retryable
                        ? tx("Check again")
                        : auth?.phase === "failed" || auth?.phase === "cancelled"
                          ? pickedShortName && methodId !== startedMethodId
                            ? tx("Sign in with {method}", { method: pickedShortName })
                            : tx("Retry sign-in")
                          : !unchecked
                            ? pickedShortName
                              ? tx("Sign in with {method}", { method: pickedShortName })
                              : tx("Sign in")
                            : accountName
                              ? tx("Check {account} sign-in", { account: accountName })
                              : tx("Check sign-in")}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={checking}
              aria-busy={checking || undefined}
              onClick={() => void checkStatus()}
            >
              {checking ? tx("Checking…") : tx("Check status")}
            </Button>
            {signOutOffer.kind === "button" ? (
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={disabled || !auth}
                onClick={() => void signOut()}
              >
                {tx("Sign out")}
              </Button>
            ) : null}
          </>
        </div>
      }
    >
      {signInTarget ? (
        <p data-sign-in-target className="pb-2 text-xs text-muted-foreground">
          {signInTarget}
        </p>
      ) : null}
      {details.method || details.vertexTarget || details.quotaProject ? (
        <div data-account-details className="grid gap-0.5 pb-2 text-xs text-muted-foreground">
          {details.method ? <p>{tx("Method: {method}", { method: details.method })}</p> : null}
          {details.vertexTarget ? (
            <p data-vertex-target>
              {details.vertexTargetFromMachine
                ? tx("Vertex AI project / location: {target}, from this machine's environment.", {
                    target: details.vertexTarget,
                  })
                : tx("Vertex AI project / location: {target}", { target: details.vertexTarget })}
            </p>
          ) : null}
          {details.quotaProject ? (
            <p data-quota-project>
              {tx(
                "Quota project of the shared Google sign-in: {quotaProject}. Requests are billed to the Vertex AI project above.",
                { quotaProject: details.quotaProject },
              )}
            </p>
          ) : null}
        </div>
      ) : null}
      {signOutOffer.kind === "external" ? (
        <p data-sign-out-note className="pb-2 text-xs text-muted-foreground">
          {tx(
            "{provider} keeps this sign-in outside the app. Sign out with {provider}'s own command on {environmentLabel}.",
            { provider: providerName, environmentLabel },
          )}
        </p>
      ) : signOutOffer.kind === "unsupported" ? (
        <p data-sign-out-note className="pb-2 text-xs text-muted-foreground">
          {tx(
            "{provider} has no sign-out the app can run. Remove its credential on {environmentLabel} to sign out.",
            { provider: providerName, environmentLabel },
          )}
        </p>
      ) : null}
      {interaction?.type === "terminal" ||
      interaction?.type === "credentials" ||
      interaction?.type === "deviceCode" ||
      (url && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction)) ||
      error ||
      query.error ? (
        <>
          {deviceCode ? (
            <section
              aria-label={`Device sign-in for ${environmentLabel}`}
              className="my-2 grid min-w-0 gap-3 rounded-md border border-border bg-muted/30 p-3 text-sm"
            >
              <p className="font-medium">
                {renderRich(tx("Sign in to {value} on {environmentLabel}"), {
                  value: provider.displayName ?? provider.driver,
                  environmentLabel: environmentLabel,
                })}
              </p>
              <p className="text-muted-foreground">
                {renderRich(
                  tx(
                    "Open the sign-in page on this device, enter this code, and approve access for the account you want to use on {environmentLabel}.",
                  ),
                  { environmentLabel: environmentLabel },
                )}
              </p>
              <div className="flex min-w-0 flex-wrap items-center gap-3">
                <code className="select-all break-all font-mono text-lg font-semibold tracking-wider">
                  {deviceCode.userCode}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  onClick={() => {
                    void writeTextToClipboard(deviceCode.userCode, "Provider sign-in code")
                      .then(() => {
                        setCopiedCode(deviceCodeKey);
                        setError(null);
                      })
                      .catch(() => setError("Could not copy the sign-in code."));
                  }}
                >
                  <CopyIcon />
                  {tx("Copy code")}
                </Button>
                {copiedCode === deviceCodeKey ? (
                  <span role="status" className="text-xs text-muted-foreground">
                    {tx("Code copied")}
                  </span>
                ) : null}
              </div>
              <p className="break-all text-xs text-muted-foreground">{deviceCode.url}</p>
              {interaction?.type === "terminal" ? (
                <p className="text-xs text-muted-foreground">
                  {tx("If the provider asks for confirmation, use the sign-in terminal below.")}
                </p>
              ) : null}
            </section>
          ) : null}
          {interaction?.type === "terminal" ? (
            <div className="py-2">
              <Suspense
                fallback={
                  <p className="text-xs text-muted-foreground">{tx("Loading sign-in terminal…")}</p>
                }
              >
                <ProviderAuthTerminal
                  key={`${auth?.flowId}:${interaction.id}`}
                  output={interaction.output}
                  outputOffset={interaction.outputOffset}
                  onResponse={(response) => {
                    if (readOnly || !auth?.flowId) return;
                    for (
                      let offset = 0;
                      offset < Math.max(1, response.data.length);
                      offset += 4_096
                    ) {
                      terminalQueue.current.push({
                        instanceId,
                        flowId: auth.flowId,
                        interactionId: interaction.id,
                        response: {
                          ...response,
                          data: response.data.slice(offset, offset + 4_096),
                        },
                      });
                    }
                    if (terminalSending.current) return;
                    terminalSending.current = true;
                    void (async () => {
                      while (terminalQueue.current.length > 0) {
                        const input = terminalQueue.current.shift()!;
                        const result = await respond({ environmentId, input });
                        if (result._tag !== "Success") {
                          terminalQueue.current = [];
                          if (!isAtomCommandInterrupted(result))
                            setError("The provider sign-in terminal is no longer available.");
                          break;
                        }
                      }
                    })()
                      .catch(() => {
                        terminalQueue.current = [];
                        setError("Could not send input to the provider sign-in terminal.");
                      })
                      .finally(() => {
                        terminalSending.current = false;
                      });
                  }}
                />
              </Suspense>
            </div>
          ) : null}
          {interaction?.type === "credentials" ? (
            <form
              className="grid gap-2 py-2 text-sm leading-normal"
              onSubmit={(event) => {
                event.preventDefault();
                void send({ type: "credentials", values }).then((sent) => {
                  if (sent) setDraft({ id: "", values: {} });
                });
              }}
            >
              {interaction.fields.map((field) => (
                <label key={field.name} className="grid gap-1">
                  {field.label}
                  <Input
                    size="sm"
                    type={field.secret ? "password" : "text"}
                    autoComplete="off"
                    value={values[field.name] ?? ""}
                    disabled={disabled}
                    maxLength={16_384}
                    showCount={!field.secret}
                    onChange={(event) => updateDraft(field.name, event.target.value)}
                  />
                </label>
              ))}
              <Button
                type="submit"
                size="sm"
                variant="outline"
                className="w-fit"
                disabled={disabled}
              >
                {tx("Connect")}
              </Button>
            </form>
          ) : null}
          {url && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction) ? (
            <form
              className="grid gap-2 py-2 text-sm leading-normal"
              onSubmit={(event) => {
                event.preventDefault();
                if (!auth?.flowId || !values.callback?.trim()) return;
                void run(() =>
                  complete({
                    environmentId,
                    input: { instanceId, flowId: auth.flowId!, callbackUrl: values.callback! },
                  }),
                ).then((sent) => {
                  if (sent) setDraft({ id: "", values: {} });
                });
              }}
            >
              <label className="grid gap-1">
                {renderRich(
                  tx("If the final localhost page does not load, paste its full URL here.{input}"),
                  {
                    input: (
                      <Input
                        size="sm"
                        id={`provider-callback-${instanceId}`}
                        type="url"
                        autoComplete="off"
                        value={values.callback ?? ""}
                        disabled={disabled}
                        maxLength={16_384}
                        showCount
                        onChange={(event) => updateDraft("callback", event.target.value)}
                      />
                    ),
                  },
                )}
              </label>
              <Button
                type="submit"
                size="sm"
                variant="outline"
                className="w-fit"
                disabled={disabled || !values.callback?.trim()}
              >
                {tx("Continue")}
              </Button>
            </form>
          ) : null}
          {error || query.error ? (
            <p role="alert" className="py-2 text-xs text-destructive-foreground">
              {error ?? query.error}
            </p>
          ) : null}
        </>
      ) : null}
      <CopilotSignInHints
        environmentId={environmentId}
        environmentLabel={environmentLabel}
        instanceId={instanceId}
        canInstallAgent={auth?.copilotCanInstallAgent === true}
        showExistingSignIns={!signedIn}
        found={signedIn && !showCopilotHost ? undefined : auth?.copilotExistingSignIns}
        message={statusMessage ?? error}
        readOnly={readOnly}
        {...(showCopilotHost
          ? {
              host: copilotHost,
              onHostChange: (choice: CopilotHostChoice) =>
                setHostDraft({ target: hostTarget, choice }),
            }
          : {})}
      />
    </SettingsRow>
  );
}
