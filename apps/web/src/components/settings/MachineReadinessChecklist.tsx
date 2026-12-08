import { maskedAccountText } from "@specweave-studio/shared/accountIdentity";
import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import { useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CheckIcon, CircleAlertIcon } from "lucide-react";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type GitHubCredentialState,
  type MachineReadiness,
  type ProjectId,
  type ServerProvider,
} from "@specweave-studio/contracts";

import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { machineHandoff } from "../../studio/machineHandoff";
import { cliOfDriver, knownProviderLabel, providerLabel } from "../../studio/projectUsageModel";
import { useCoordinatorProvider } from "../../studio/useCoordinatorProvider";
import { MachineBasicsOn } from "../onboarding/MachineBasics";
import { FullDiskAccessRow } from "../access/FullDiskAccess";
import { Button } from "../ui/button";
import { GitHubCredentialCard, useGitHubCredentialCardAvailable } from "./GitHubCredentialCard";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";

const providerName = (provider: ServerProvider) =>
  provider.displayName ?? providerLabel(cliOfDriver(provider.driver, provider.instanceId));

/** What makes git use gh's sign-in; the same command provisioning runs. */
const SETUP_GIT_COMMAND = "gh auth setup-git --hostname github.com";

const REPOSITORY_PROBLEM: Record<MachineReadiness["repositories"][number]["status"], string> = {
  ok: "Reachable",
  "no-origin": "No origin; it stays local",
  "no-access": "No read access from this machine",
  timeout: "The origin did not answer",
  error: "git could not check it",
};

function Row({
  ok,
  title,
  detail,
  children,
}: {
  readonly ok: boolean | null;
  readonly title: string;
  readonly detail?: string | null;
  readonly children?: React.ReactNode;
}) {
  const tx = useTx();
  const shownTitle = tx(title);
  return (
    <li className="flex min-w-0 items-start gap-2" data-slot="readiness-row" data-ok={ok ?? "info"}>
      {ok === false ? (
        <CircleAlertIcon
          aria-label={tx("Needs attention")}
          className="mt-0.5 size-3.5 shrink-0 text-warning-foreground"
        />
      ) : (
        <CheckIcon
          aria-label={tx("Ready")}
          className="mt-0.5 size-3.5 shrink-0 text-success-foreground"
        />
      )}
      <div className="min-w-0 flex-1">
        {/* A short detail, such as the signed-in account, shares the title's line. */}
        {detail && detail.length <= 60 ? (
          <p className="wrap-anywhere">
            {shownTitle}
            <span className="text-xs text-muted-foreground"> · {detail}</span>
          </p>
        ) : (
          <>
            <p className="wrap-anywhere">{shownTitle}</p>
            {detail ? (
              <p className="wrap-anywhere text-xs text-muted-foreground">{detail}</p>
            ) : null}
          </>
        )}
        {children}
      </div>
    </li>
  );
}

/** A provider id the machine does not list, by a name people know, never the raw id. */
const missingProviderName = (instanceId: string) =>
  knownProviderLabel(cliOfDriver(instanceId, instanceId)) ?? "The coordinator's coding agent";

/**
 * The provider rows to show. A moved coordinator needs only the provider it runs with:
 * other providers' sign-ins are hidden. While that provider is unknown (the coordinator
 * has not synced there yet), every enabled one is listed, so the list is never blank.
 * `missing` names a coordinator provider the machine does not offer.
 */
export function readinessProviders(
  providers: ReadonlyArray<ServerProvider>,
  coordinator: { readonly only: boolean; readonly instanceId: string | null },
): { readonly shown: ReadonlyArray<ServerProvider>; readonly missing: string | null } {
  const enabled = providers.filter((provider) => provider.enabled && provider.installed);
  if (!coordinator.only || coordinator.instanceId === null)
    return { shown: enabled, missing: null };
  const shown = enabled.filter((provider) => provider.instanceId === coordinator.instanceId);
  if (shown.length > 0) return { shown, missing: null };
  const known = providers.find((provider) => provider.instanceId === coordinator.instanceId);
  return {
    shown,
    missing: known ? providerName(known) : missingProviderName(coordinator.instanceId),
  };
}

/**
 * What a machine still needs before a project runs there: provider and GitHub
 * sign-ins, read access to each repository origin and the tools the project's
 * actions call. Every check runs on that machine with its own credentials, and
 * signing in happens there too; no credential passes through this browser.
 */
export function MachineReadinessChecklist({
  environmentId,
  environmentLabel,
  projectId,
  autoCheck = true,
  coordinatorOnly = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly projectId?: ProjectId | null;
  readonly autoCheck?: boolean;
  /** Lists only the provider the project's coordinator runs with there. */
  readonly coordinatorOnly?: boolean;
}) {
  const tx = useTx();
  const coordinatorProvider = useCoordinatorProvider(
    environmentId,
    coordinatorOnly ? (projectId ?? null) : null,
  );
  const check = useAtomCommand(machineHandoff.readiness, { reportFailure: false });
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const gitHubCardAvailable = useGitHubCredentialCardAvailable(environmentId);
  const [report, setReport] = useState<MachineReadiness | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [signingIn, setSigningIn] = useState<string | null>(null);
  // What SpecWithCode uses there for GitHub, from the card; a saved, copied or variable
  // token signs SpecWithCode in even while gh itself is not.
  const [gitHubAccess, setGitHubAccess] = useState<GitHubCredentialState | null>(null);
  const started = useRef(false);

  const run = useCallback(async () => {
    setChecking(true);
    setError(null);
    const result = await check({
      environmentId,
      input: projectId ? { projectId } : {},
    });
    setChecking(false);
    if (result._tag === "Failure") {
      const cause = squashAtomCommandFailure(result);
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : `${environmentLabel} could not be checked. It may run an older SpecWithCode.`,
      );
      return;
    }
    setReport(result.value);
  }, [check, environmentId, environmentLabel, projectId]);

  useEffect(() => {
    if (!autoCheck || started.current) return;
    started.current = true;
    void run();
  }, [autoCheck, run]);

  const { shown: enabled, missing } = readinessProviders(providers, {
    only: coordinatorOnly,
    instanceId: coordinatorProvider,
  });
  const blocked =
    report?.repositories.filter((repo) => repo.status !== "ok" && repo.status !== "no-origin") ??
    [];
  const missingTools = report?.tools.filter((tool) => !tool.found) ?? [];
  // An old gh cannot report its login, so it is not driven from here: it is updated first.
  const ghOutdated = report?.github.status === "unknown" && report.github.outdated === true;
  // The card shows what GitHub access the machine has and offers what it lacks; it never
  // runs gh's sign-in where gh is missing, outdated or already holds a login.
  const offerGitHubSignIn =
    gitHubCardAvailable &&
    (report?.github.status === "signed-out" || report?.github.status === "unknown");
  const tokenAccess =
    gitHubAccess?.inUse != null && gitHubAccess.inUse.source !== "gh" ? gitHubAccess.inUse : null;
  const tokenTitle =
    tokenAccess === null
      ? null
      : `GitHub: signed in${tokenAccess.login ? ` as ${tokenAccess.login}` : ""} (${
          tokenAccess.source === "copied"
            ? `copied from ${gitHubAccess?.saved?.copiedFrom ?? "another machine"}`
            : tokenAccess.source === "saved"
              ? "token saved in Settings"
              : gitHubAccess?.environmentVariables.join(", ")
        })`;
  // gh auth login is only suggested where nothing signs SpecWithCode in and gh holds no login.
  const suggestGhLogin =
    tokenAccess === null &&
    (gitHubAccess === null || gitHubAccess.ghAccounts.length === 0) &&
    (report?.github.status === "signed-out" || report?.github.status === "unknown") &&
    !ghOutdated;

  return (
    <section
      className="space-y-2 text-sm"
      data-slot="machine-readiness"
      aria-label={tx("Ready to work on {environmentLabel}", { environmentLabel })}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          {renderRich(tx("Ready to work on {environmentLabel}?"), {
            environmentLabel: environmentLabel,
          })}
        </h3>
        <Button size="xs" variant="outline" disabled={checking} onClick={() => void run()}>
          {checking ? tx("Checking…") : report ? tx("Check again") : tx("Check readiness")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {renderRich(
          tx(
            "Coding-agent sign-ins are never copied between machines. Each one happens on {environmentLabel} itself.",
          ),
          { environmentLabel: environmentLabel },
        )}
      </p>
      {/* Git, Node.js, SpecWeave and gh on that machine, installed there over its own connection. */}
      <div data-slot="machine-readiness-basics">
        <h4 className="text-xs font-medium text-muted-foreground">{tx("Machine basics")}</h4>
        <MachineBasicsOn environmentId={environmentId} />
      </div>
      <ul className="space-y-1">
        {missing ? (
          <Row
            ok={false}
            title={`${missing}: not set up on ${environmentLabel}`}
            detail={`The coordinator runs with it. Install and turn it on in Settings › Providers on ${environmentLabel}.`}
          />
        ) : enabled.length === 0 ? (
          <Row ok={false} title={tx("No coding agent is installed and enabled there.")} />
        ) : (
          enabled.map((provider) => {
            const signedIn = provider.auth.status === "authenticated";
            const account =
              maskedAccountText(provider.auth.email) ?? maskedAccountText(provider.auth.label);
            return (
              <Row
                key={provider.instanceId}
                ok={provider.auth.status === "unknown" ? null : signedIn}
                title={`${providerName(provider)}: ${signedIn ? "signed in" : provider.auth.status === "unknown" ? "sign-in not reported" : "not signed in"}`}
                detail={signedIn ? account : null}
              >
                {!signedIn && canManageProviders ? (
                  signingIn === provider.instanceId ? (
                    <div className="mt-2 rounded-lg border p-2">
                      <ProviderAuthenticationSection
                        key={`${environmentId}:${provider.instanceId}`}
                        environmentId={environmentId}
                        environmentLabel={environmentLabel}
                        instanceId={provider.instanceId}
                        provider={provider}
                        readOnly={false}
                      />
                    </div>
                  ) : (
                    <Button
                      className="mt-1"
                      size="xs"
                      variant="outline"
                      onClick={() => setSigningIn(provider.instanceId)}
                    >
                      {renderRich(tx("Sign in on {environmentLabel}"), {
                        environmentLabel: environmentLabel,
                      })}
                    </Button>
                  )
                ) : null}
              </Row>
            );
          })
        )}
        {report && (
          <Row
            ok={
              tokenAccess !== null || report.github.status === "signed-in"
                ? true
                : report.github.status === "unknown"
                  ? null
                  : false
            }
            title={
              tokenTitle ??
              (report.github.status === "signed-in"
                ? `GitHub CLI: signed in as ${report.github.accounts.map((account) => `${account.login} (${account.host})`).join(", ")}`
                : report.github.status === "not-installed"
                  ? tx("GitHub CLI: not installed")
                  : report.github.status === "signed-out"
                    ? tx("GitHub CLI: not signed in")
                    : tx("GitHub CLI: sign-in unknown"))
            }
            detail={
              tokenAccess !== null
                ? null
                : report.github.status === "not-installed"
                  ? `Pull requests need it. Run specwithcode provision on ${environmentLabel}.`
                  : ghOutdated
                    ? `This gh is too old to report its sign-in. Update gh on ${environmentLabel}, then sign in.`
                    : report.github.status === "signed-out"
                      ? `Pull requests need it.${report.github.detail ? ` ${report.github.detail}` : ""}`
                      : report.github.detail
            }
          >
            {gitHubCardAvailable ? (
              <GitHubCredentialCard
                environmentId={environmentId}
                environmentLabel={environmentLabel}
                onChanged={() => void run()}
                onState={setGitHubAccess}
              />
            ) : null}
            {suggestGhLogin ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {tx(
                  offerGitHubSignIn
                    ? "Or, in a terminal on {environmentLabel}, run gh auth login."
                    : "In a terminal on {environmentLabel}, run gh auth login.",
                  { environmentLabel },
                )}
              </p>
            ) : null}
          </Row>
        )}
        {report?.credentialHelper && (
          <Row
            ok={
              report.credentialHelper.status === "unknown"
                ? null
                : report.credentialHelper.status === "configured"
            }
            title={
              report.credentialHelper.status === "configured"
                ? report.credentialHelper.usesGh
                  ? tx("Git uses the GitHub CLI's sign-in")
                  : tx("Git has its own credential helper for GitHub")
                : report.credentialHelper.status === "missing"
                  ? tx("Git has no credential helper for GitHub")
                  : tx("Git credential helper: unknown")
            }
            detail={
              report.credentialHelper.status === "missing"
                ? `Clones over HTTPS need it. In a terminal on ${environmentLabel}, run ${SETUP_GIT_COMMAND}.`
                : null
            }
          />
        )}
        {report && report.folder && (
          <Row
            ok={blocked.length === 0}
            title={
              blocked.length === 0
                ? `${report.repositories.length} ${report.repositories.length === 1 ? "repository" : "repositories"} checked; every origin is readable`
                : `${blocked.length} of ${report.repositories.length} repositories cannot reach their origin`
            }
            detail={
              report.repositoriesTruncated ? "Only the first 64 repositories were checked." : null
            }
          >
            {blocked.length > 0 && (
              <ul className="mt-1 space-y-1 text-xs">
                {blocked.map((repo) => (
                  <li key={repo.path} className="wrap-anywhere">
                    <span className="font-mono">{repo.path}</span> ({repo.origin ?? tx("no origin")}
                    ): {REPOSITORY_PROBLEM[repo.status]}
                    {repo.detail ? `. ${repo.detail}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </Row>
        )}
        {report && report.tools.length > 0 && (
          <Row
            ok={missingTools.length === 0}
            title={
              missingTools.length === 0
                ? tx("Every tool the project's actions call is installed")
                : `Missing tools: ${missingTools.map((tool) => tool.name).join(", ")}`
            }
            detail={
              missingTools.length > 0
                ? `Used by ${[...new Set(missingTools.map((tool) => tool.action))].join(", ")}. Install them on ${environmentLabel}.`
                : null
            }
          />
        )}
      </ul>
      <FullDiskAccessRow environmentId={environmentId} environmentLabel={environmentLabel} />
      {error && (
        <p role="alert" className="wrap-anywhere text-xs text-destructive-foreground">
          {error}
        </p>
      )}
    </section>
  );
}
