/**
 * Settings > Integrations > Slack: one workspace per machine, signed in with
 * the person's own Slack app. Three steps set it up (create the app from a
 * prefilled manifest, paste its Client ID, connect); once connected the tab
 * shows the workspace, what Slack granted and which projects may search,
 * read or send with approval. The token never reaches this page.
 *
 * @module SlackTab
 */
import type { EnvironmentId, ProjectId, SlackProjectService } from "@specweave-studio/contracts";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  SLACK_CLIENT_ID_PATTERN,
  SLACK_PROJECT_SERVICES,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { useTx } from "../../../i18n";
import { renderRich } from "../../../i18n/rich";
import { useAideEnabled } from "../../../hooks/useSettings";
import { useProjects, useServerConfigs } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { teamRulesToolLock } from "../../../teamRules/teamRulesView";
import { SlackIcon } from "../../Icons";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { toastManager } from "../../ui/toast";
import { ArchivedDisclosure } from "../ArchivedDisclosure";
import { partitionGoogleProjects } from "../googleAccountSettings.logic";
import { PersonalDataAccessSection } from "../PersonalDataAccessSection";
import { useSettingsScope } from "../SettingsScopeContext";
import { SettingsSection } from "../settingsLayout";
import { TeamRulesInert, TeamRulesLockNote } from "../TeamRulesLock";
import { IntegrationsMachineState, IntegrationsTabPanel } from "./IntegrationsTabStrip";
import {
  SLACK_SCOPE_LIST,
  SLACK_SERVICE_INFO,
  describeSlackAccess,
  isSlackCallbackPaste,
  isSlackScopeGranted,
  safeSlackWorkspaceUrl,
  slackServiceGranted,
  toggleSlackService,
} from "./slackCapabilities";

/** One numbered set-up step. */
function SetupStep({
  number,
  title,
  done,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly done: boolean;
  readonly children: ReactNode;
}) {
  const tx = useTx();
  return (
    <li className="flex min-w-0 gap-3" data-slack-step={number}>
      <span
        aria-hidden="true"
        className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums ${
          done ? "bg-success/12 text-success-foreground" : "bg-muted text-foreground"
        }`}
      >
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="font-medium text-sm" data-slack-step-title>
          {tx(title)}
          {done ? <span className="sr-only"> ({tx("done")})</span> : null}
        </span>
        {children}
      </div>
    </li>
  );
}

export function SlackSettingsPanel() {
  const tx = useTx();
  // The machine picked in the scope line; this tab sets up one machine at a time.
  const environmentId: EnvironmentId | null = useSettingsScope().environment?.environmentId ?? null;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const configs = useServerConfigs();
  const config = environmentId === null ? undefined : configs.get(environmentId);
  // Disconnect and Remove stay outside the lock, so access can always be taken away.
  const teamRulesLock = teamRulesToolLock(config?.teamRules, "slack");
  const supported = config?.environment.capabilities.slack === true;
  const query = useEnvironmentQuery(
    environmentId === null || !canRead || !supported
      ? null
      : serverEnvironment.slackStatus({ environmentId, input: {} }),
  );
  const status = query.data ?? null;
  const configureClient = useAtomCommand(serverEnvironment.configureSlackClient, {
    reportFailure: false,
  });
  const startSignIn = useAtomCommand(serverEnvironment.startSlackSignIn, { reportFailure: false });
  const completeSignIn = useAtomCommand(serverEnvironment.completeSlackSignIn, {
    reportFailure: false,
  });
  const setProjectAccess = useAtomCommand(serverEnvironment.setSlackProjectAccess, {
    reportFailure: false,
  });
  const disconnect = useAtomCommand(serverEnvironment.disconnectSlack, { reportFailure: false });
  const remove = useAtomCommand(serverEnvironment.removeSlack, { reportFailure: false });

  const [clientId, setClientId] = useState("");
  const [replacingClient, setReplacingClient] = useState(false);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);

  const allProjects = useProjects();
  const aideEnabled = useAideEnabled();
  const scratchRoot = config?.scratchWorkspaceRoot ?? null;
  const statusProjects = status?.projects;
  const projectsWithAccess = useMemo(
    () =>
      (statusProjects ?? [])
        .filter((entry) => entry.services.length > 0)
        .map((entry) => entry.projectId),
    [statusProjects],
  );
  const { assistants, active, automated, archived } = useMemo(
    () =>
      partitionGoogleProjects(
        allProjects.filter((project) => project.environmentId === environmentId),
        () => scratchRoot,
        { enabled: aideEnabled, keepIds: projectsWithAccess },
      ),
    [aideEnabled, allProjects, environmentId, projectsWithAccess, scratchRoot],
  );

  // While Slack's consent screen is open in another tab, re-read so the result shows up here.
  const signingIn = status?.connectionState === "signing-in";
  const { refresh } = query;
  useEffect(() => {
    if (!signingIn) return;
    const timer = window.setInterval(refresh, 3_000);
    return () => window.clearInterval(timer);
  }, [signingIn, refresh]);

  const run = async <A,>(
    title: string,
    action: () => Promise<AtomCommandResult<A, unknown>>,
  ): Promise<AtomCommandResult<A, unknown> | null> => {
    setBusy(true);
    try {
      const result = await action();
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: tx(title),
          description: failure instanceof Error ? failure.message : "The host refused the change.",
        });
        return null;
      }
      return result;
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const trimmedId = clientId.trim();
  const clientIdLooksValid = SLACK_CLIENT_ID_PATTERN.test(trimmedId);
  const saveClient = () => {
    if (environmentId === null || !clientIdLooksValid) return;
    void run("Could not save the Client ID", () =>
      configureClient({ environmentId, input: { clientId: trimmedId } }),
    ).then((result) => {
      if (result === null) return;
      setClientId("");
      setReplacingClient(false);
    });
  };

  const beginSignIn = () => {
    if (environmentId === null) return;
    // Opened inside the click so the browser allows it; pointed at Slack once the host answers.
    const tab = window.open("about:blank", "_blank");
    void run("Could not start Slack sign-in", () => startSignIn({ environmentId, input: {} })).then(
      (result) => {
        const url = result?._tag === "Success" ? result.value.signIn?.authorizationUrl : undefined;
        if (url && tab) tab.location.href = url;
        else tab?.close();
      },
    );
  };

  const finishFromPaste = () => {
    if (environmentId === null) return;
    void run("Could not finish Slack sign-in", () =>
      completeSignIn({ environmentId, input: { callbackUrl: pasted.trim() } }),
    ).then((result) => {
      if (result !== null) setPasted("");
    });
  };

  const toggleService = (projectId: ProjectId, service: SlackProjectService, on: boolean) => {
    if (environmentId === null || status === null) return;
    const current = status.projects.find((entry) => entry.projectId === projectId)?.services ?? [];
    void run("Could not change project access", () =>
      setProjectAccess({
        environmentId,
        input: { projectId, services: toggleSlackService(current, service, on) },
      }),
    );
  };

  const state = status?.connectionState ?? null;
  // A workspace stays shown while signing in again, so its projects and Disconnect stay in reach.
  const hasWorkspace = status?.workspace != null;
  const workspaceUrl = safeSlackWorkspaceUrl(status?.workspace?.url);
  const clientSaved = status?.clientId != null;
  const showClientInput = status !== null && (!clientSaved || replacingClient);

  const badge =
    state === "connected" ? (
      <Badge variant="success">{tx("Connected")}</Badge>
    ) : state === "needs-sign-in" ? (
      <Badge variant="warning">{tx("Sign in again")}</Badge>
    ) : state === "signing-in" ? (
      <Badge variant="info">{tx("Signing in")}</Badge>
    ) : state === "signed-out" ? (
      <Badge variant="secondary">{tx("Not connected")}</Badge>
    ) : undefined;

  const renderProjectRow = (project: (typeof active)[number], assistant = false) => {
    if (status === null) return null;
    const title = projectDisplayTitle(project, project.title);
    const enabled = status.projects.find((entry) => entry.projectId === project.id)?.services ?? [];
    return (
      <li
        key={project.id}
        data-slack-project={project.id}
        className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium text-sm">{title}</span>
          <span className="text-muted-foreground text-xs">
            {tx(describeSlackAccess(enabled))}
            {assistant ? ` · ${tx("Personal")}` : ""}
          </span>
        </span>
        <TeamRulesInert lock={teamRulesLock}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {SLACK_PROJECT_SERVICES.map((service) => {
              const info = SLACK_SERVICE_INFO[service];
              const granted = slackServiceGranted(status, service);
              return (
                <label
                  key={service}
                  className={`flex items-center gap-1.5 text-xs ${
                    granted ? "text-foreground" : "text-muted-foreground"
                  }`}
                >
                  <Switch
                    size="sm"
                    checked={granted && enabled.includes(service)}
                    disabled={!canWrite || busy || !granted}
                    aria-label={tx(info.ariaLabel, { title })}
                    onCheckedChange={(on) => toggleService(project.id, service, on)}
                  />
                  {tx(info.label)}
                </label>
              );
            })}
          </div>
        </TeamRulesInert>
      </li>
    );
  };

  return (
    <SettingsSection
      title="Slack"
      icon={<SlackIcon className="size-4" />}
      id="slack"
      headerAction={badge}
    >
      <div className="flex flex-col gap-1 px-3 py-3 text-muted-foreground text-sm sm:px-4">
        <p>
          {tx(
            "Let agents search and read the Slack channels you can see. They post as you only after you press Send on a card with the exact message.",
          )}
        </p>
        <p className="text-xs">
          {tx(
            "You sign in with a Slack app of your own, so nothing is shared with Persi. The sign-in stays on this machine.",
          )}
        </p>
        {teamRulesLock ? <TeamRulesLockNote lock={teamRulesLock} /> : null}
      </div>

      {config !== undefined && !supported ? (
        <p className="border-t px-3 py-3 text-muted-foreground text-sm sm:px-4">
          {renderRich(
            tx(
              "The Persi service this app is connected to (version {serverVersion}) is older than Slack support. Update that service to use it.",
            ),
            { serverVersion: config.environment.serverVersion },
          )}
        </p>
      ) : null}
      {query.error ? (
        <p className="border-t px-3 py-3 text-destructive-foreground text-sm sm:px-4">
          {query.error}
        </p>
      ) : null}

      {status !== null && !hasWorkspace ? (
        <TeamRulesInert lock={teamRulesLock}>
          <ol
            aria-label={tx("Set up Slack")}
            data-testid="slack-setup"
            className="flex flex-col gap-5 border-t px-3 py-4 sm:px-4"
          >
            <SetupStep number={1} title="Create your Slack app" done={clientSaved}>
              <span className="text-muted-foreground text-xs">
                {tx(
                  "Slack opens with the app's name, the address it returns to and the seven permissions below filled in. Pick your workspace, then press Create.",
                )}
              </span>
              <div>
                <Button
                  size="sm"
                  variant={clientSaved ? "outline" : "default"}
                  render={<a href={status.manifestUrl} target="_blank" rel="noreferrer" />}
                >
                  {tx("Create your Slack app")}
                  <ExternalLinkIcon aria-hidden />
                </Button>
              </div>
              <span className="text-muted-foreground text-xs">
                {renderRich(tx("Slack returns to {redirectUrl}."), {
                  redirectUrl: (
                    <span className="font-mono [overflow-wrap:anywhere]">{status.redirectUrl}</span>
                  ),
                })}
              </span>
            </SetupStep>

            <SetupStep
              number={2}
              title="Paste the Client ID"
              done={clientSaved && !replacingClient}
            >
              <span className="text-muted-foreground text-xs">
                {tx(
                  "In your new app, open Basic Information and copy the Client ID. It is not a secret, and no client secret is needed.",
                )}
              </span>
              {showClientInput ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    size="sm"
                    autoComplete="off"
                    spellCheck={false}
                    inputMode="decimal"
                    aria-label={tx("Slack app Client ID")}
                    placeholder="1234567890.9876543210"
                    value={clientId}
                    disabled={!canWrite || busy}
                    onChange={(event) => setClientId(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveClient();
                    }}
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={!canWrite || busy || !clientIdLooksValid}
                      onClick={saveClient}
                    >
                      {tx("Save")}
                    </Button>
                    {replacingClient ? (
                      <Button size="sm" variant="outline" onClick={() => setReplacingClient(false)}>
                        {tx("Cancel")}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono">{status.clientId}</span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canWrite || busy}
                    onClick={() => setReplacingClient(true)}
                  >
                    {tx("Change")}
                  </Button>
                </div>
              )}
              {trimmedId !== "" && !clientIdLooksValid ? (
                <span className="text-destructive-foreground text-xs">
                  {tx("A Client ID is two numbers joined by a dot.")}
                </span>
              ) : null}
            </SetupStep>

            <SetupStep number={3} title="Connect" done={false}>
              <span className="text-muted-foreground text-xs">
                {tx("Slack asks you to allow the permissions, then sends you back here.")}
              </span>
              {status.lastError ? (
                <span role="alert" className="text-destructive-foreground text-xs">
                  {status.lastError}
                </span>
              ) : null}
              <div>
                <Button
                  size="sm"
                  variant={clientSaved ? "default" : "outline"}
                  disabled={!canWrite || busy || !clientSaved}
                  onClick={beginSignIn}
                >
                  {tx("Connect Slack")}
                </Button>
              </div>
            </SetupStep>
          </ol>
        </TeamRulesInert>
      ) : null}

      {status?.signIn && teamRulesLock === null ? (
        <div className="mx-3 mb-4 flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm sm:mx-4">
          <span>
            {renderRich(tx("Finish in the {a}. This page updates when Slack sends you back."), {
              a: (
                <a
                  className="underline"
                  href={status.signIn.authorizationUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {tx("Slack sign-in tab")}
                </a>
              ),
            })}
          </span>
          <span className="text-muted-foreground text-xs">
            {renderRich(
              tx(
                "Slack returns to {redirectUrl}. If Persi runs on another machine, that page will not load: copy the address from the browser and paste it here.",
              ),
              {
                redirectUrl: (
                  <span className="font-mono [overflow-wrap:anywhere]">{status.redirectUrl}</span>
                ),
              },
            )}
          </span>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              size="sm"
              autoComplete="off"
              spellCheck={false}
              aria-label={tx("Address Slack sent you to")}
              placeholder="http://localhost:…/api/slack/oauth/callback?code=…&state=…"
              value={pasted}
              disabled={!canWrite || busy}
              onChange={(event) => setPasted(event.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!canWrite || busy || !isSlackCallbackPaste(pasted)}
              onClick={finishFromPaste}
            >
              {tx("Finish sign-in")}
            </Button>
          </div>
        </div>
      ) : null}

      {status !== null && hasWorkspace ? (
        <div
          className="flex flex-col gap-3 border-t px-3 py-4 sm:px-4"
          data-testid="slack-workspace"
        >
          <div className="flex flex-col gap-0.5">
            <span className="font-medium text-sm">
              {workspaceUrl !== undefined ? (
                <a
                  className="underline-offset-2 hover:underline"
                  href={workspaceUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {status.workspace.name}
                </a>
              ) : (
                (status.workspace?.name ?? tx("Slack workspace"))
              )}
            </span>
            {status.user ? (
              <span className="text-muted-foreground text-xs">
                {tx("Signed in as {name}", { name: status.user.name ?? status.user.id })}
              </span>
            ) : null}
          </div>
          {state === "needs-sign-in" ? (
            <div
              role="status"
              className="flex flex-col gap-2 rounded-md bg-warning/8 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <span>
                {tx(
                  "Slack no longer accepts this sign-in. Sign in again; each project's access is kept.",
                )}
              </span>
              <TeamRulesInert lock={teamRulesLock}>
                <Button size="sm" disabled={!canWrite || busy} onClick={beginSignIn}>
                  {tx("Sign in again")}
                </Button>
              </TeamRulesInert>
            </div>
          ) : null}
          {status.lastError && state !== "needs-sign-in" ? (
            <span className="text-destructive-foreground text-xs">{status.lastError}</span>
          ) : null}
        </div>
      ) : null}

      {status !== null && hasWorkspace ? (
        <div className="flex flex-col border-t">
          <div className="flex flex-col gap-1 px-3 pt-4 pb-2 sm:px-4">
            <span className="font-medium text-sm">{tx("What Persi may do in Slack")}</span>
            <span className="text-muted-foreground text-xs">
              {tx("Each permission your Slack app grants, and why Persi asks for it.")}
            </span>
          </div>
          <ul className="flex flex-col pb-2" aria-label={tx("Slack permissions")}>
            {SLACK_SCOPE_LIST.map((info) => {
              const granted = isSlackScopeGranted(status, info.scope);
              return (
                <li
                  key={info.scope}
                  data-slack-scope={info.scope}
                  data-granted={granted}
                  className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3 sm:px-4"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-sm">{tx(info.label)}</span>
                    <span className="text-muted-foreground text-xs">{tx(info.reason)}</span>
                    <span className="font-mono text-2xs text-muted-foreground">{info.scope}</span>
                  </span>
                  <Badge variant={granted ? "success" : "warning"} className="shrink-0 self-start">
                    {granted ? tx("Granted") : tx("Not granted")}
                  </Badge>
                </li>
              );
            })}
          </ul>
          {status.missingScopes.length > 0 && state === "connected" ? (
            <div className="flex flex-col gap-2 border-t px-3 py-3 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-4">
              <span className="text-muted-foreground">
                {tx(
                  "Slack did not grant every permission. Check the app's User Token Scopes, then sign in again.",
                )}
              </span>
              <TeamRulesInert lock={teamRulesLock}>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!canWrite || busy}
                  onClick={beginSignIn}
                >
                  {tx("Sign in again")}
                </Button>
              </TeamRulesInert>
            </div>
          ) : null}
        </div>
      ) : null}

      {status !== null && hasWorkspace ? (
        <div className="flex flex-col border-t" data-testid="slack-projects">
          <div className="flex flex-col gap-1 px-3 pt-4 pb-2 sm:px-4">
            <span className="font-medium text-sm">{tx("Projects on this machine")}</span>
            <span className="text-muted-foreground text-xs">
              {tx(
                "Personal projects may search and read from the start. Other projects start with no access; turn on only what their agents need.",
              )}
            </span>
          </div>
          {assistants.length + active.length + automated.length + archived.length === 0 ? (
            <p className="px-3 pb-4 text-muted-foreground text-sm sm:px-4">
              {tx("No projects yet. Add one to let its agents use Slack.")}
            </p>
          ) : (
            <>
              <ul className="flex flex-col pb-2">
                {assistants.map((project) => renderProjectRow(project, true))}
                {active.map((project) => renderProjectRow(project))}
              </ul>
              <ArchivedDisclosure count={automated.length} label={tx("automated")} className="pb-1">
                <ul className="flex flex-col">
                  {automated.map((project) => renderProjectRow(project))}
                </ul>
              </ArchivedDisclosure>
              <ArchivedDisclosure count={archived.length} className="pb-2">
                <ul className="flex flex-col">
                  {archived.map((project) => renderProjectRow(project))}
                </ul>
              </ArchivedDisclosure>
            </>
          )}
        </div>
      ) : null}

      {environmentId !== null && hasWorkspace ? (
        <PersonalDataAccessSection environmentId={environmentId} canWrite={canWrite} />
      ) : null}

      {status !== null && (hasWorkspace || clientSaved) ? (
        <div className="flex flex-col gap-3 border-t px-3 py-3 sm:px-4">
          {hasWorkspace ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">
                {tx(
                  "Disconnect forgets the sign-in and keeps the Client ID and each project's access.",
                )}
              </span>
              <Button
                size="xs"
                variant="outline"
                disabled={!canWrite || busy || environmentId === null}
                onClick={() => {
                  if (environmentId === null) return;
                  void run("Could not disconnect Slack", () =>
                    disconnect({ environmentId, input: {} }),
                  );
                }}
              >
                {tx("Disconnect")}
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted-foreground text-xs">
              {tx(
                "Remove forgets the sign-in, the Client ID and every project's Slack access on this machine.",
              )}
            </span>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={!canWrite || busy || environmentId === null}
              onClick={() => {
                if (environmentId === null) return;
                void run("Could not remove Slack", () => remove({ environmentId, input: {} }));
              }}
            >
              {tx("Remove")}
            </Button>
          </div>
        </div>
      ) : null}
    </SettingsSection>
  );
}

/** The Slack tab: the selected machine's workspace, or why it cannot be set up right now. */
export function SlackTab() {
  return (
    <IntegrationsTabPanel tab="slack">
      {/* The panel turns its own controls off for a sign-in that may only look,
          so the steps and the permission list stay open to read. */}
      <IntegrationsMachineState disableRows={false}>
        <SlackSettingsPanel />
      </IntegrationsMachineState>
    </IntegrationsTabPanel>
  );
}
