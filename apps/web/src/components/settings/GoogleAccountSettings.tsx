import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import type {
  GoogleAccountStatus,
  GoogleConnectedAccount,
  GoogleScopeSet,
  GoogleService,
  ProjectId,
} from "@specweave-studio/contracts";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  GOOGLE_ACCOUNT_LABEL_MAX,
  GOOGLE_CLIENT_ID_PATTERN,
  GOOGLE_CLIENT_SECRET_PATTERN,
  GOOGLE_READ_SERVICES,
  GOOGLE_SERVICES,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@specweave-studio/client-runtime/state/runtime";
import { Link, useLocation } from "@tanstack/react-router";
import { CalendarClockIcon, MailIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { useProjects, useServerConfigs } from "../../state/entities";
import { useAideEnabled, usePrimarySettings } from "../../hooks/useSettings";
import { findMachineAssistant } from "../../studio/personalAssistant";
import { useEnvironmentHttpBaseUrl, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { teamRulesToolLock } from "../../teamRules/teamRulesView";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { ArchivedDisclosure } from "./ArchivedDisclosure";
import {
  capabilityOf,
  describeEffectiveAccess,
  disabledGoogleToggleReason,
  formatCapabilityList,
  pendingGoogleGrants,
  servicesOfScopeSet,
  servicesToGrantFor,
  toggleServiceWithDependencies,
  wantedServicesWithDependencies,
} from "./googleAccountCapabilities";
import { GoogleAccountCapabilitiesOverview } from "./GoogleAccountCapabilitiesOverview";
import { GooglePercyAccessSection } from "./GooglePercyAccessSection";
import {
  bulkServiceChanges,
  enableAllChanges,
  googleBriefingAction,
  partitionGoogleProjects,
  readGoogleClientJson,
} from "./googleAccountSettings.logic";
import { MORNING_BRIEFING_TEMPLATE } from "./scheduledTasksSettings.logic";
import { PersonalDataAccessSection } from "./PersonalDataAccessSection";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsSection } from "./settingsLayout";
import { TeamRulesInert, TeamRulesLockNote } from "./TeamRulesLock";

const listServices = (services: ReadonlyArray<GoogleService>, scopeSet: GoogleScopeSet) =>
  formatCapabilityList(services, false, scopeSet);

/** The saved accounts; a server from before several accounts reports one at the top level. */
const accountsOf = (status: GoogleAccountStatus | null): ReadonlyArray<GoogleConnectedAccount> => {
  if (status === null) return [];
  if (status.accounts !== undefined) return status.accounts;
  if (!status.connected && status.projects.length === 0) return [];
  return [
    {
      id: "primary",
      email: status.email,
      label: null,
      connected: status.connected,
      services: status.services,
      projects: status.projects,
      lastError: status.lastError,
    },
  ];
};

const accountTitle = (account: GoogleConnectedAccount) =>
  account.label
    ? `${account.label} · ${account.email ?? "Google account"}`
    : (account.email ?? "Google account");

export function GoogleAccountSettingsPanel() {
  const tx = useTx();
  const returnTo = useLocation({ select: (location) => location.href });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const settingsScope = useOptionalSettingsScope();
  const environmentId = settingsScope?.environment?.environmentId ?? primaryEnvironmentId;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const configs = useServerConfigs();
  const config = environmentId === null ? undefined : configs.get(environmentId);
  // Disconnect stays outside every lock below, so access can always be removed.
  const teamRulesLock = teamRulesToolLock(config?.teamRules, "google");
  const supported = config?.environment.capabilities.googleAccount === true;
  const query = useEnvironmentQuery(
    environmentId === null || !canRead || !supported
      ? null
      : serverEnvironment.googleAccountStatus({ environmentId, input: {} }),
  );
  const status = query.data ?? null;
  const configureClient = useAtomCommand(serverEnvironment.configureGoogleClient, {
    reportFailure: false,
  });
  const startSignIn = useAtomCommand(serverEnvironment.startGoogleSignIn, { reportFailure: false });
  const completeSignIn = useAtomCommand(serverEnvironment.completeGoogleSignIn, {
    reportFailure: false,
  });
  const setProjectAccess = useAtomCommand(serverEnvironment.setGoogleProjectAccess, {
    reportFailure: false,
  });
  const disconnect = useAtomCommand(serverEnvironment.disconnectGoogleAccount, {
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.removeGoogleAccount, { reportFailure: false });
  const openDrivePicker = useAtomCommand(serverEnvironment.openGoogleDrivePicker, {
    reportFailure: false,
  });
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const setLabel = useAtomCommand(serverEnvironment.setGoogleAccountLabel, {
    reportFailure: false,
  });

  // Several accounts: the project switches below are for the one picked here.
  const accounts = accountsOf(status);
  const multiAccount = status?.accounts !== undefined;
  const [pickedAccount, setPickedAccount] = useState<string | null>(null);
  const selected =
    accounts.find((account) => account.id === pickedAccount) ??
    accounts.find((account) => account.connected) ??
    accounts[0] ??
    null;
  const scopedServices = selected?.connected ? selected.services : [];
  const scopedProjects = selected?.projects ?? [];
  // The shared client asks for narrower scopes (no mail reading, chosen Drive files, send
  // only); a person's own client gets the full set. Older servers report neither: full.
  const signInScopeSet: GoogleScopeSet =
    status?.clientSource === "studio" && status.clientConfigured ? "shared" : "full";
  const accountScopeSet: GoogleScopeSet = selected?.connected
    ? (selected.scopeSet ?? "full")
    : signInScopeSet;
  const accountInput = multiAccount && selected !== null ? { account: selected.id } : {};
  const [labels, setLabels] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** The account a project uses when its agents name none: its chosen one, else the first it may read. */
  const defaultAccountOf = (projectId: ProjectId) => {
    const chosen = status?.defaults?.find((entry) => entry.projectId === projectId)?.account;
    const readable = accounts.filter(
      (account) =>
        account.connected &&
        account.projects.some(
          (entry) =>
            entry.projectId === projectId &&
            entry.services.some((service) => account.services.includes(service)),
        ),
    );
    return (readable.find((account) => account.id === chosen) ?? readable[0])?.id ?? null;
  };

  const allProjects = useProjects();
  const scratchRoot = config?.scratchWorkspaceRoot ?? null;
  const aideEnabled = useAideEnabled();
  const percyShared = usePrimarySettings(
    (settings) => settings.personalAssistantShared.enabled === true,
  );
  const statusAccounts = status?.accounts;
  const statusProjects = status?.projects;
  const projectsWithAccess = useMemo(
    () => [
      ...new Set(
        [...(statusAccounts?.flatMap((account) => account.projects) ?? statusProjects ?? [])]
          .filter((entry) => entry.services.length > 0)
          .map((entry) => entry.projectId),
      ),
    ],
    [statusAccounts, statusProjects],
  );
  const {
    assistants,
    active: projects,
    automated: automatedProjects,
    archived: archivedProjects,
  } = useMemo(
    () =>
      partitionGoogleProjects(
        allProjects.filter((project) => project.environmentId === environmentId),
        () => scratchRoot,
        { enabled: aideEnabled, keepIds: projectsWithAccess },
      ),
    [aideEnabled, allProjects, environmentId, projectsWithAccess, scratchRoot],
  );
  // The one assistant the host sets a Proactive briefing up for.
  const machineAssistantId =
    environmentId === null ? undefined : findMachineAssistant(allProjects, environmentId)?.id;

  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [replacingClient, setReplacingClient] = useState(false);
  const [editingPermissions, setEditingPermissions] = useState(false);
  // Only the boxes the person changed; the rest follow what Google already granted,
  // so reconnecting to add Draft replies keeps every capability already approved.
  const [choices, setChoices] = useState<ReadonlyMap<GoogleService, boolean>>(() => new Map());
  const [prevEnvironmentId, setPrevEnvironmentId] = useState(environmentId);
  if (environmentId !== prevEnvironmentId) {
    setPrevEnvironmentId(environmentId);
    setChoices(new Map());
    setPickedAccount(null);
    setEditingPermissions(false);
  }
  const selectedAccountId = selected?.id ?? null;
  const [prevSelectedAccountId, setPrevSelectedAccountId] = useState<string | null>(
    selectedAccountId,
  );
  if (selectedAccountId !== prevSelectedAccountId) {
    setPrevSelectedAccountId(selectedAccountId);
    setChoices(new Map());
    setEditingPermissions(false);
  }
  const granted = status?.connected ? status.services : [];
  const wantedFrom = (base: ReadonlyArray<GoogleService>) =>
    wantedServicesWithDependencies(choices, base, signInScopeSet);
  const wanted = wantedFrom(scopedServices.length > 0 ? scopedServices : granted);
  const pendingGrants =
    status?.connected === true ? pendingGoogleGrants(scopedServices, wanted) : [];
  const untickedGranted =
    status?.connected === true && scopedServices.some((service) => choices.get(service) === false);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);

  // While Google's consent screen is open in another tab, re-read so the result shows up here.
  const signingIn = status?.signIn != null;
  const { refresh } = query;
  useEffect(() => {
    if (!signingIn) return;
    const timer = window.setInterval(refresh, 3_000);
    return () => window.clearInterval(timer);
  }, [signingIn, refresh]);

  // Access starts off; right after an account connects, offer every active project in one click.
  const connected = status?.connected;
  const [seenConnected, setSeenConnected] = useState(connected);
  const [offerEnableAll, setOfferEnableAll] = useState(false);
  if (connected !== undefined && connected !== seenConnected) {
    setSeenConnected(connected);
    setOfferEnableAll(seenConnected === false && connected);
  }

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
          title,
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
  const trimmedSecret = clientSecret.trim();
  const clientLooksValid =
    GOOGLE_CLIENT_ID_PATTERN.test(trimmedId) && GOOGLE_CLIENT_SECRET_PATTERN.test(trimmedSecret);
  const showClientForm = status !== null && (!status.clientConfigured || replacingClient);
  // Services that predate Studio's own client report none; any client there is the person's.
  const clientSource = status?.clientSource ?? (status?.clientConfigured ? "own" : null);
  const usesOwnClient = clientSource === "own";

  const saveClientPair = (pair: { readonly clientId: string; readonly clientSecret: string }) => {
    if (environmentId === null) return;
    void run("Could not save the OAuth client", () =>
      configureClient({ environmentId, input: pair }),
    ).then((result) => {
      if (result === null) return;
      setClientId("");
      setClientSecret("");
      setReplacingClient(false);
    });
  };
  const saveClient = () => saveClientPair({ clientId: trimmedId, clientSecret: trimmedSecret });
  const [clientFileError, setClientFileError] = useState<string | null>(null);
  /** Reads the downloaded client file in the browser and saves its pair; the file never leaves this page. */
  const uploadClientFile = (file: File | undefined) => {
    setClientFileError(null);
    if (file === undefined) return;
    if (file.size > 64_000) {
      setClientFileError(tx("That file is too large to be a Google client file."));
      return;
    }
    void file.text().then((text) => {
      const read = readGoogleClientJson(text);
      if ("error" in read) {
        setClientFileError(tx(read.error));
        return;
      }
      if (
        !GOOGLE_CLIENT_ID_PATTERN.test(read.clientId) ||
        !GOOGLE_CLIENT_SECRET_PATTERN.test(read.clientSecret)
      ) {
        setClientFileError(tx("That file has no Desktop app client ID and secret."));
        return;
      }
      saveClientPair(read);
    });
  };

  /** Opens Google Picker for one account, so its agents can read the files the person picks. */
  const chooseDriveFiles = (accountId: string) => {
    if (environmentId === null) return;
    const tab = window.open("about:blank", "_blank");
    void run("Could not open Google Picker", () =>
      openDrivePicker({ environmentId, input: { account: accountId } }),
    ).then((result) => {
      const path = result?._tag === "Success" ? result.value.path : undefined;
      if (path && tab)
        tab.location.href = new URL(path, httpBaseUrl ?? window.location.origin).href;
      else tab?.close();
    });
  };

  /** Signs in again to `accountId`, or adds whichever account the person picks at Google. */
  const beginSignIn = (accountId?: string, overrideServices?: ReadonlyArray<GoogleService>) => {
    if (environmentId === null) return;
    // Opened inside the click so the browser allows it; pointed at Google once the host answers.
    const tab = window.open("about:blank", "_blank");
    // Reconnecting keeps what that account granted; a new account starts from reading.
    const base =
      accountId === undefined
        ? []
        : (accountsOf(status).find((account) => account.id === accountId)?.services ?? granted);
    const services: GoogleService[] =
      overrideServices !== undefined
        ? [...overrideServices]
        : accountId !== undefined && selected !== null && accountId !== selected.id
          ? [...(base.length > 0 ? base : (["calendar", "gmail", "drive"] as const))]
          : [...wantedFrom(base)];
    void run("Could not start Google sign-in", () =>
      startSignIn({
        environmentId,
        input: {
          services,
          ...(accountId === undefined || !multiAccount ? {} : { account: accountId }),
        },
      }),
    ).then((result) => {
      const url = result?._tag === "Success" ? result.value.signIn?.authorizationUrl : undefined;
      if (url && tab) tab.location.href = url;
      else tab?.close();
    });
  };

  const finishFromPaste = () => {
    if (environmentId === null) return;
    void run("Could not finish Google sign-in", () =>
      completeSignIn({ environmentId, input: { callbackUrl: pasted.trim() } }),
    ).then((result) => {
      if (result !== null) setPasted("");
    });
  };

  const toggleService = (projectId: ProjectId, service: GoogleService, on: boolean) => {
    if (environmentId === null || status === null) return;
    const current = scopedProjects.find((entry) => entry.projectId === projectId)?.services ?? [];
    const services = toggleServiceWithDependencies(current, service, on, accountScopeSet);
    void run("Could not change project access", () =>
      setProjectAccess({ environmentId, input: { projectId, services, ...accountInput } }),
    );
  };

  const makeDefault = (projectId: ProjectId) => {
    if (environmentId === null || selected === null) return;
    const services = scopedProjects.find((entry) => entry.projectId === projectId)?.services ?? [];
    void run("Could not change the default account", () =>
      setProjectAccess({
        environmentId,
        input: { projectId, services: [...services], account: selected.id, makeDefault: true },
      }),
    );
  };

  const saveLabel = (account: GoogleConnectedAccount) => {
    const label = labels.get(account.id);
    if (environmentId === null || label === undefined) return;
    void run("Could not rename the account", () =>
      setLabel({ environmentId, input: { account: account.id, label: label.trim() || null } }),
    ).then((result) => {
      // A refused rename keeps what the person typed.
      if (result === null) return;
      setLabels((current) => {
        const next = new Map(current);
        next.delete(account.id);
        return next;
      });
    });
  };

  const applyChanges = async (
    title: string,
    changes: ReadonlyArray<{ projectId: ProjectId; services: ReadonlyArray<GoogleService> }>,
  ) => {
    if (environmentId === null || changes.length === 0) return;
    setBusy(true);
    try {
      for (const change of changes) {
        const result = await setProjectAccess({
          environmentId,
          input: { projectId: change.projectId, services: [...change.services], ...accountInput },
        });
        if (result._tag === "Failure") {
          if (!isAtomCommandInterrupted(result)) {
            const failure = squashAtomCommandFailure(result);
            toastManager.add({
              type: "error",
              title,
              description:
                failure instanceof Error ? failure.message : "The host refused the change.",
            });
          }
          return;
        }
      }
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const activeIds = projects.map((project) => project.id);
  const setServiceForAll = (service: GoogleService, on: boolean) => {
    if (status === null) return;
    // Disabling also covers automated and archived projects, so nothing keeps reading behind a
    // collapsed list.
    const ids = on
      ? activeIds
      : [...activeIds, ...[...automatedProjects, ...archivedProjects].map((project) => project.id)];
    void applyChanges(
      on ? "Could not enable access" : "Could not disable access",
      bulkServiceChanges(scopedProjects, ids, service, on, accountScopeSet),
    );
  };
  // One click grants reading only; Gmail drafts writes, so it stays a per-project choice.
  const grantedReads = scopedServices.filter((service) => GOOGLE_READ_SERVICES.includes(service));
  const enableAllPending =
    status === null ? [] : enableAllChanges(scopedProjects, activeIds, grantedReads);

  const renderProjectRow = (project: (typeof projects)[number], assistant = false) => {
    if (status === null) return null;
    const title = projectDisplayTitle(project, project.title);
    const enabled = scopedProjects.find((entry) => entry.projectId === project.id)?.services ?? [];
    const effective = describeEffectiveAccess(scopedServices, enabled, accountScopeSet);
    const isDefault = selected !== null && defaultAccountOf(project.id) === selected.id;
    const briefing = googleBriefingAction(enabled, {
      assistant,
      // An archived assistant gets no routine set up for it.
      machineAssistant:
        assistant &&
        project.id === machineAssistantId &&
        project.workspaceSettings?.archived !== true,
      aideEnabled,
    });
    return (
      <li
        key={project.id}
        className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate font-medium text-sm">{title}</span>
          <span className="text-muted-foreground text-xs" data-effective-access>
            {tx(effective.text)}
          </span>
          {assistant && !aideEnabled ? (
            <span className="text-muted-foreground text-xs">
              {tx("Hidden on this machine. You can still turn its access off here.")}
            </span>
          ) : null}
        </span>
        <TeamRulesInert lock={teamRulesLock}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {servicesOfScopeSet(accountScopeSet).map((service) => {
              const capability = capabilityOf(service, accountScopeSet);
              const isGranted = scopedServices.includes(service);
              const disabledInfo = disabledGoogleToggleReason({
                isGranted,
                canWrite,
                teamRulesLocked: teamRulesLock !== null,
              });
              return (
                <div key={service} className="flex flex-wrap items-center gap-1.5">
                  <label
                    className={`flex items-center gap-1.5 text-xs ${
                      disabledInfo === null ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    <Switch
                      size="sm"
                      checked={isGranted && enabled.includes(service)}
                      disabled={!canWrite || busy || !isGranted}
                      aria-label={tx("{service} for {title}", {
                        service: tx(capability.label),
                        title,
                      })}
                      onCheckedChange={(on) => toggleService(project.id, service, on)}
                    />
                    {tx(capability.shortLabel)}
                  </label>
                  {disabledInfo !== null ? (
                    <span className="text-2xs text-muted-foreground">
                      {tx(disabledInfo.reason)}
                    </span>
                  ) : null}
                  {disabledInfo?.actionLabel !== null &&
                  disabledInfo !== null &&
                  canWrite &&
                  !busy &&
                  teamRulesLock === null ? (
                    <button
                      type="button"
                      className="text-2xs font-medium text-foreground underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() =>
                        beginSignIn(
                          selected?.id,
                          servicesToGrantFor(scopedServices, service, accountScopeSet),
                        )
                      }
                    >
                      {tx(disabledInfo.actionLabel)}
                    </button>
                  ) : null}
                </div>
              );
            })}
            {accounts.length > 1 && enabled.length > 0 && selected?.connected === true ? (
              isDefault ? (
                <Badge variant="secondary">{tx("Default account")}</Badge>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!canWrite || busy}
                  aria-label={tx("Make {account} the default for {title}", {
                    account: selected === null ? tx("this account") : accountTitle(selected),
                    title,
                  })}
                  onClick={() => makeDefault(project.id)}
                >
                  {tx("Make default")}
                </Button>
              )
            ) : null}
            {briefing === "proactive" ? (
              <Button
                size="xs"
                variant="outline"
                render={
                  <Link
                    to="/settings/scheduled-tasks"
                    search={{ environmentId: project.environmentId }}
                  />
                }
              >
                {tx("Proactive briefing")}
              </Button>
            ) : briefing === "morning" ? (
              <Button
                size="xs"
                variant="ghost-muted"
                render={
                  <Link
                    to="/settings/scheduled-tasks"
                    search={{
                      template: MORNING_BRIEFING_TEMPLATE,
                      projectId: project.id,
                      returnTo,
                    }}
                  />
                }
              >
                <CalendarClockIcon aria-hidden />
                {tx("Morning briefing")}
              </Button>
            ) : null}
          </div>
        </TeamRulesInert>
      </li>
    );
  };

  return (
    <SettingsPageContainer>
      <SettingsSection
        title="Google account"
        icon={<MailIcon className="size-4" />}
        id="google-account"
        headerAction={
          status?.connected ? (
            <Badge variant="success">{tx("Connected")}</Badge>
          ) : status?.clientConfigured ? (
            <Badge variant="secondary">{tx("Not connected")}</Badge>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-1 px-3 py-3 text-muted-foreground text-sm sm:px-4">
          <p>
            {tx(
              "Choose which Google capabilities this machine may ask for, then decide whether Persi, your projects, or other machines may use them.",
            )}
          </p>
          {teamRulesLock ? <TeamRulesLockNote lock={teamRulesLock} /> : null}
        </div>

        <GoogleAccountCapabilitiesOverview
          connected={status?.connected === true}
          grantedServices={scopedServices}
          scopeSet={accountScopeSet}
        />

        {config !== undefined && !supported ? (
          <p className="px-3 py-3 text-muted-foreground text-sm sm:px-4">
            {renderRich(
              tx(
                "The SpecWithCode service this app is connected to (version {serverVersion}) is older than Google account support. Update that service to use it.",
              ),
              { serverVersion: config.environment.serverVersion },
            )}
          </p>
        ) : null}
        {query.error ? (
          <p className="px-3 py-3 text-destructive-foreground text-sm sm:px-4">{query.error}</p>
        ) : null}

        {status !== null && showClientForm && teamRulesLock === null ? (
          <div className="flex flex-col gap-3 border-t px-3 py-4 sm:px-4">
            <div className="flex flex-col gap-1">
              <span className="font-medium text-sm">{tx("Your own OAuth client")}</span>
              <span className="text-muted-foreground text-xs">
                {status.clientConfigured
                  ? tx(
                      "SpecWithCode's shared client can read your calendar, read Drive files you choose and send mail you approve. To let agents read your mail and search all of Drive, set up your own client. It takes about ten minutes and is free.",
                    )
                  : tx(
                      "This SpecWithCode build has no Google client of its own, so connecting needs one from your Google account.",
                    )}
              </span>
            </div>
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-xs">
              <li>
                {renderRich(tx("Open {a} and create a project in Personal mode."), {
                  a: (
                    <a
                      className="underline"
                      href="https://console.cloud.google.com/auth/overview/personal"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {tx("Google Cloud Personal mode")}
                    </a>
                  ),
                })}
              </li>
              <li>
                {tx("Enable the Gmail API, the Google Calendar API and the Google Drive API.")}
              </li>
              <li>
                {renderRich(
                  tx(
                    "Create an OAuth client of type {span}, tick {span2}, and download its JSON file.",
                  ),
                  {
                    span: <span className="font-medium">{tx("Desktop app")}</span>,
                    span2: (
                      <span className="font-medium">
                        {tx("Use this client for an AI-powered agent")}
                      </span>
                    ),
                  },
                )}
              </li>
              <li>{tx("Upload that file here, or paste the client ID and secret below.")}</li>
            </ol>
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium">{tx("Client JSON file")}</span>
              <input
                type="file"
                accept="application/json,.json"
                aria-label={tx("Upload the Google client JSON file")}
                disabled={!canWrite || busy}
                className="text-xs file:mr-2 file:rounded-md file:border file:bg-transparent file:px-2 file:py-1 file:text-xs"
                onChange={(event) => {
                  uploadClientFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </label>
            {clientFileError !== null ? (
              <span className="text-destructive-foreground text-xs">{clientFileError}</span>
            ) : null}
            <Input
              size="sm"
              autoComplete="off"
              spellCheck={false}
              aria-label={tx("Google OAuth client ID")}
              placeholder="1234567890-abc123.apps.googleusercontent.com"
              value={clientId}
              disabled={!canWrite || busy}
              onChange={(event) => setClientId(event.target.value)}
            />
            <Input
              size="sm"
              type="password"
              autoComplete="off"
              spellCheck={false}
              aria-label={tx("Google OAuth client secret")}
              placeholder="GOCSPX-..."
              value={clientSecret}
              disabled={!canWrite || busy}
              onChange={(event) => setClientSecret(event.target.value)}
            />
            {trimmedId !== "" && !GOOGLE_CLIENT_ID_PATTERN.test(trimmedId) ? (
              <span className="text-destructive-foreground text-xs">
                {tx("A client ID ends in .apps.googleusercontent.com.")}
              </span>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={!canWrite || busy || !clientLooksValid}
                onClick={saveClient}
              >
                {tx("Save client")}
              </Button>
              {replacingClient ? (
                <Button size="sm" variant="outline" onClick={() => setReplacingClient(false)}>
                  {tx("Cancel")}
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {status?.clientConfigured && (!showClientForm || teamRulesLock !== null) ? (
          <div className="flex flex-col gap-3 border-t px-3 py-4 sm:px-4">
            {usesOwnClient ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate text-muted-foreground">
                  {renderRich(tx("Your OAuth client {span}"), {
                    span: <span className="font-mono text-xs">{status.clientId}</span>,
                  })}
                </span>
                <TeamRulesInert lock={teamRulesLock}>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={!canWrite || busy}
                    onClick={() => setReplacingClient(true)}
                  >
                    {tx("Replace client")}
                  </Button>
                </TeamRulesInert>
              </div>
            ) : null}

            {accounts.length > 1 ? (
              <ul className="flex flex-col gap-2">
                {accounts.map((account) => {
                  const draft = labels.get(account.id);
                  return (
                    <li
                      key={account.id}
                      className="flex flex-col gap-2 rounded-md border px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 truncate">
                          <span className="font-medium">{accountTitle(account)}</span>
                          <span className="text-muted-foreground">
                            {" "}
                            ·{" "}
                            {account.connected
                              ? tx("granted: {value}", {
                                  value:
                                    listServices(account.services, account.scopeSet ?? "full") ||
                                    tx("none"),
                                })
                              : tx("not connected")}
                          </span>
                        </span>
                        <div className="flex flex-wrap gap-1">
                          <TeamRulesInert lock={teamRulesLock}>
                            {(() => {
                              const isSelectedAccount =
                                selected !== null && account.id === selected.id;
                              const accountWanted = isSelectedAccount
                                ? wantedFrom(account.services)
                                : new Set<GoogleService>(
                                    account.services.length > 0
                                      ? account.services
                                      : ["calendar", "gmail", "drive"],
                                  );
                              const accountPending = account.connected
                                ? pendingGoogleGrants(account.services, accountWanted)
                                : [];
                              return (
                                <Button
                                  size="xs"
                                  variant={accountPending.length > 0 ? "default" : "outline"}
                                  disabled={!canWrite || busy || accountWanted.size === 0}
                                  aria-label={`${account.connected ? "Reconnect" : "Connect"} ${accountTitle(account)}`}
                                  onClick={() => beginSignIn(account.id)}
                                >
                                  {accountPending.length > 0
                                    ? tx("Grant {value}", {
                                        value: listServices(
                                          accountPending,
                                          account.scopeSet ?? "full",
                                        ),
                                      })
                                    : account.connected
                                      ? tx("Reconnect")
                                      : tx("Connect")}
                                </Button>
                              );
                            })()}
                          </TeamRulesInert>
                          {account.connected ? (
                            <Button
                              size="xs"
                              variant="destructive-outline"
                              disabled={!canWrite || busy || environmentId === null}
                              aria-label={`Disconnect ${accountTitle(account)}`}
                              onClick={() => {
                                if (environmentId === null) return;
                                void run("Could not disconnect", () =>
                                  disconnect({ environmentId, input: { account: account.id } }),
                                );
                              }}
                            >
                              {tx("Disconnect")}
                            </Button>
                          ) : null}
                          <Button
                            size="xs"
                            variant="destructive-outline"
                            disabled={!canWrite || busy || environmentId === null}
                            aria-label={`Remove ${accountTitle(account)}`}
                            onClick={() => {
                              if (environmentId === null) return;
                              void run("Could not remove the account", () =>
                                disconnect({
                                  environmentId,
                                  input: { account: account.id, forget: true },
                                }),
                              );
                            }}
                          >
                            {tx("Remove")}
                          </Button>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <Input
                          size="sm"
                          aria-label={`Label for ${account.email ?? "this account"}`}
                          placeholder={tx("Label, such as Work or Personal")}
                          maxLength={GOOGLE_ACCOUNT_LABEL_MAX}
                          value={draft ?? account.label ?? ""}
                          disabled={!canWrite || busy}
                          onChange={(event) =>
                            setLabels((current) =>
                              new Map(current).set(account.id, event.target.value),
                            )
                          }
                        />
                        {draft !== undefined && draft.trim() !== (account.label ?? "") ? (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!canWrite || busy}
                            onClick={() => saveLabel(account)}
                          >
                            {tx("Save label")}
                          </Button>
                        ) : null}
                      </div>
                      {account.lastError ? (
                        <span className="text-destructive-foreground text-xs">
                          {account.lastError}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : status.connected ? (
              <div className="flex flex-col gap-1 text-sm">
                <span>
                  {renderRich(tx("Signed in as {span}. Granted in Google: {value}."), {
                    span: <span className="font-medium">{status.email ?? tx("your account")}</span>,
                    value: listServices(status.services, accountScopeSet) || tx("none"),
                  })}
                </span>
                {status.lastError ? (
                  <span className="text-destructive-foreground text-xs">{status.lastError}</span>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <span className="font-medium text-sm">{tx("Connect your Google account")}</span>
                <span className="text-muted-foreground text-xs">
                  {tx(
                    "Pick which capabilities to ask Google for. Read-only permissions are checked by default; Draft replies (you send) is optional and requires Read mail.",
                  )}
                </span>
              </div>
            )}

            {status.connected &&
            !editingPermissions &&
            pendingGrants.length === 0 &&
            !untickedGranted ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!canWrite || busy}
                  onClick={() => setEditingPermissions(true)}
                >
                  {tx("Change Google permissions")}
                </Button>
                <span className="text-muted-foreground text-xs">
                  {tx("Changes take effect only after you confirm them in Google.")}
                </span>
              </div>
            ) : (
              <TeamRulesInert lock={teamRulesLock}>
                <div className="flex flex-col gap-2">
                  {status.connected ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-muted-foreground text-xs">
                        {tx(
                          "Choose what to ask Google for. Changes take effect only after you confirm them in Google.",
                        )}
                      </span>
                      {pendingGrants.length === 0 && !untickedGranted ? (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setEditingPermissions(false)}
                        >
                          {tx("Hide")}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    {servicesOfScopeSet(signInScopeSet).map((service) => {
                      const capability = capabilityOf(service, signInScopeSet);
                      const isPendingGrant =
                        status.connected &&
                        wanted.has(service) &&
                        !scopedServices.includes(service);
                      return (
                        <label key={service} className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={wanted.has(service)}
                            disabled={!canWrite || busy}
                            aria-label={tx("Ask Google for {service}", {
                              service: tx(capability.label),
                            })}
                            onCheckedChange={(checked) => {
                              const on = checked === true;
                              setChoices((current) => {
                                const next = new Map(current).set(service, on);
                                if (on) {
                                  for (const required of capability.requires ?? []) {
                                    next.set(required, true);
                                  }
                                } else {
                                  for (const candidate of GOOGLE_SERVICES) {
                                    if (
                                      capabilityOf(candidate, signInScopeSet).requires?.includes(
                                        service,
                                      )
                                    ) {
                                      next.set(candidate, false);
                                    }
                                  }
                                }
                                return next;
                              });
                            }}
                          />
                          <span>{tx(capability.label)}</span>
                          {isPendingGrant ? (
                            <Badge variant="warning" size="sm">
                              {tx("Needs Google sign-in")}
                            </Badge>
                          ) : null}
                        </label>
                      );
                    })}
                  </div>
                  {pendingGrants.length > 0 ? (
                    <div
                      role="status"
                      className="rounded-lg border border-warning/35 bg-warning/8 px-3 py-2 text-xs text-foreground"
                    >
                      {tx(
                        "Not granted in Google yet: {value}. Approve it in Google below before turning it on for Persi or projects.",
                        { value: listServices(pendingGrants, accountScopeSet) },
                      )}
                    </div>
                  ) : null}
                  {untickedGranted ? (
                    <span className="text-muted-foreground text-xs">
                      {tx(
                        "Unticking a permission asks for fewer permissions next time you reconnect. To revoke a permission you already granted at Google, disconnect this account or remove SpecWithCode in your Google Account settings.",
                      )}
                    </span>
                  ) : null}
                </div>
              </TeamRulesInert>
            )}

            <div className="flex flex-wrap gap-2">
              {accounts.length <= 1 ? (
                <TeamRulesInert lock={teamRulesLock}>
                  <Button
                    size="sm"
                    variant={!status.connected || pendingGrants.length > 0 ? "default" : "outline"}
                    disabled={!canWrite || busy || wanted.size === 0}
                    onClick={() => beginSignIn(accounts[0]?.id)}
                  >
                    {!status.connected
                      ? tx("Connect Google")
                      : pendingGrants.length > 0
                        ? tx("Grant {value} in Google", {
                            value: listServices(pendingGrants, accountScopeSet),
                          })
                        : tx("Reconnect")}
                  </Button>
                </TeamRulesInert>
              ) : null}
              {multiAccount && status.connected ? (
                <TeamRulesInert lock={teamRulesLock}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canWrite || busy || wanted.size === 0}
                    onClick={() => beginSignIn()}
                  >
                    {tx("Add another Google account")}
                  </Button>
                </TeamRulesInert>
              ) : null}
              {status.connected && accounts.length <= 1 ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canWrite || busy || environmentId === null}
                  onClick={() => {
                    if (environmentId === null) return;
                    void run("Could not disconnect", () =>
                      disconnect({ environmentId, input: {} }),
                    );
                  }}
                >
                  {tx("Disconnect")}
                </Button>
              ) : null}
            </div>

            {clientSource === "studio" && !status.connected ? (
              <span className="text-muted-foreground text-xs">
                {tx(
                  "If Google says it has not verified SpecWithCode yet, choose Advanced, then Go to SpecWithCode.",
                )}
              </span>
            ) : null}

            {status.signIn && teamRulesLock === null ? (
              <div className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm">
                <span>
                  {renderRich(
                    tx("Finish in the {a}. This page updates when Google sends you back."),
                    {
                      a: (
                        <a
                          className="underline"
                          href={status.signIn.authorizationUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {tx("Google sign-in tab")}
                        </a>
                      ),
                    },
                  )}
                </span>
                <span className="text-muted-foreground text-xs">
                  {renderRich(
                    tx(
                      "Google returns to {redirectUri}. If SpecWithCode runs on another machine, that page will not load: copy the address from the browser and paste it here.",
                    ),
                    { redirectUri: status.signIn.redirectUri },
                  )}
                </span>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    size="sm"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={tx("Address Google sent you to")}
                    placeholder="http://127.0.0.1:…/api/google/oauth/callback?state=…&code=…"
                    value={pasted}
                    disabled={!canWrite || busy}
                    onChange={(event) => setPasted(event.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canWrite || busy || !pasted.includes("code=")}
                    onClick={finishFromPaste}
                  >
                    {tx("Finish sign-in")}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {status?.connected ? (
          <div className="flex flex-col border-t">
            {accounts.length > 1 ? (
              <div className="flex flex-col gap-1 px-3 pt-4 sm:px-4">
                <span className="text-muted-foreground text-xs">
                  {tx(
                    "Agents use the default account unless asked for another, and may read every account turned on here.",
                  )}
                </span>
                <div
                  role="group"
                  aria-label={tx("Google account")}
                  className="flex flex-wrap gap-1 pt-1"
                >
                  {accounts.map((account) => (
                    <Button
                      key={account.id}
                      size="xs"
                      variant={account.id === selected?.id ? "default" : "outline"}
                      aria-pressed={account.id === selected?.id}
                      onClick={() => {
                        setPickedAccount(account.id);
                        setChoices(new Map());
                      }}
                    >
                      {accountTitle(account)}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            <GooglePercyAccessSection
              percyShared={percyShared}
              assistantCount={assistants.length}
              grantedServices={scopedServices}
              rows={assistants.map((assistant) => renderProjectRow(assistant, true))}
            />
            <div
              className={`flex flex-col gap-1 px-3 pt-4 pb-2 sm:px-4${assistants.length > 0 ? " border-t" : ""}`}
            >
              <span className="font-medium text-sm">
                {accounts.length > 1
                  ? tx("Projects on this machine (per account)")
                  : tx("Projects on this machine")}
              </span>
              <span className="text-muted-foreground text-xs">
                {tx(
                  "Regular projects start with no access. Turn on only the capabilities a project's agents need.",
                )}
              </span>
            </div>
            {offerEnableAll && enableAllPending.length > 0 ? (
              <div
                role="status"
                className="mx-3 mb-2 flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm sm:mx-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <span>
                  {renderRich(
                    tx(
                      projects.length === 1
                        ? "Connected. Let the active project read {value2}?"
                        : "Connected. Let all {length} active projects read {value2}?",
                    ),
                    {
                      length: projects.length,
                      value2: listServices(grantedReads, accountScopeSet),
                    },
                  )}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="xs"
                    disabled={!canWrite || busy}
                    onClick={() => {
                      setOfferEnableAll(false);
                      void applyChanges("Could not enable access", enableAllPending);
                    }}
                  >
                    {tx("Enable for all active projects")}
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => setOfferEnableAll(false)}>
                    {tx("Not now")}
                  </Button>
                </div>
              </div>
            ) : null}
            {projects.length === 0 &&
            automatedProjects.length === 0 &&
            archivedProjects.length === 0 ? (
              <p className="px-3 pb-4 text-muted-foreground text-sm sm:px-4">
                {assistants.length > 0
                  ? tx("No projects yet. Persi above can already use this account.")
                  : tx("No projects yet. Add one to let its agents read this account.")}
              </p>
            ) : (
              <>
                {scopedServices.length > 0 && projects.length > 0 ? (
                  <div className="flex flex-col gap-1 border-b px-3 pb-2 sm:px-4">
                    {GOOGLE_SERVICES.filter((service) => scopedServices.includes(service)).map(
                      (service) => {
                        const label = tx(capabilityOf(service, accountScopeSet).shortLabel);
                        const onCount = projects.filter((project) =>
                          scopedProjects
                            .find((entry) => entry.projectId === project.id)
                            ?.services.includes(service),
                        ).length;
                        const anyOn =
                          bulkServiceChanges(
                            scopedProjects,
                            [...projects, ...automatedProjects, ...archivedProjects].map(
                              (project) => project.id,
                            ),
                            service,
                            false,
                            accountScopeSet,
                          ).length > 0;
                        return (
                          <div
                            key={service}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-muted-foreground">
                              {renderRich(tx("{span} · {onCount} of {length} active"), {
                                span: <span className="font-medium text-foreground">{label}</span>,
                                onCount: onCount,
                                length: projects.length,
                              })}
                            </span>
                            <div className="flex gap-1">
                              {GOOGLE_READ_SERVICES.includes(service) ? (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={!canWrite || busy || onCount === projects.length}
                                  aria-label={tx("Enable {service} for all active projects", {
                                    service: label,
                                  })}
                                  onClick={() => setServiceForAll(service, true)}
                                >
                                  {tx("Enable for all active projects")}
                                </Button>
                              ) : null}
                              <Button
                                size="xs"
                                variant="outline"
                                disabled={!canWrite || busy || !anyOn}
                                aria-label={tx("Disable {service} for all projects", {
                                  service: label,
                                })}
                                onClick={() => setServiceForAll(service, false)}
                              >
                                {tx("Disable all")}
                              </Button>
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                ) : null}
                {projects.length > 0 ? (
                  <ul className="flex flex-col py-2">
                    {projects.map((project) => renderProjectRow(project))}
                  </ul>
                ) : (
                  <p className="px-3 py-2 text-muted-foreground text-sm sm:px-4">
                    {tx("No active projects of your own here.")}
                  </p>
                )}
                <ArchivedDisclosure
                  count={automatedProjects.length}
                  label={tx("automated")}
                  className="pb-1"
                >
                  <ul className="flex flex-col">
                    {automatedProjects.map((project) => renderProjectRow(project))}
                  </ul>
                </ArchivedDisclosure>
                <ArchivedDisclosure count={archivedProjects.length} className="pb-2">
                  <ul className="flex flex-col">
                    {archivedProjects.map((project) => renderProjectRow(project))}
                  </ul>
                </ArchivedDisclosure>
              </>
            )}
          </div>
        ) : null}

        {status?.drivePicker === true &&
        selected?.connected === true &&
        selected.scopeSet === "shared" &&
        selected.services.includes("drive") &&
        teamRulesLock === null ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-3 sm:px-4">
            <span className="text-muted-foreground text-xs">
              {tx(
                "Agents can read only the Drive files you choose for {account}. Searching all of Drive needs your own OAuth client.",
                { account: accountTitle(selected) },
              )}
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={!canWrite || busy}
              onClick={() => chooseDriveFiles(selected.id)}
            >
              {tx("Choose Drive files")}
            </Button>
          </div>
        ) : null}

        {status !== null && clientSource === "studio" && !showClientForm ? (
          <div className="border-t px-3 py-3 sm:px-4">
            <Button
              size="xs"
              variant="outline"
              disabled={!canWrite || busy}
              onClick={() => setReplacingClient(true)}
            >
              {tx("Use your own OAuth client")}
            </Button>
          </div>
        ) : null}

        {environmentId !== null && status?.connected ? (
          <PersonalDataAccessSection environmentId={environmentId} canWrite={canWrite} />
        ) : null}

        {status?.connected || usesOwnClient || (status?.projects.length ?? 0) > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-3 sm:px-4">
            <span className="text-muted-foreground text-xs">
              {tx(
                "Remove forgets every sign-in, your own OAuth client if you saved one, and every project's access on this machine.",
              )}
            </span>
            <Button
              size="xs"
              variant="destructive-outline"
              disabled={!canWrite || busy || environmentId === null}
              onClick={() => {
                if (environmentId === null) return;
                void run("Could not remove the Google account", () =>
                  remove({ environmentId, input: {} }),
                );
              }}
            >
              {tx("Remove")}
            </Button>
          </div>
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
