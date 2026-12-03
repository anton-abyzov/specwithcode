import { useTx } from "../../i18n";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProviderInstanceId } from "@specweave-studio/contracts";

import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { WizardFooter, WizardPanel } from "../ui/wizard";
import { ProviderAuthenticationSection } from "./ProviderAuthenticationSection";
import { resolveProviderSignInState } from "./providerSignInState.logic";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsRow } from "./settingsLayout";

/** Sign-in uses the saved instance's environment and credentials, just like chat. */
export function ProviderWizardAuthenticationStep({
  environmentId,
  environmentLabel,
  instanceId,
  onFinish,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly instanceId: ProviderInstanceId;
  readonly onFinish: () => void;
}) {
  const tx = useTx();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const provider = providers.find((candidate) => candidate.instanceId === instanceId);
  const query = useEnvironmentQuery(
    serverEnvironment.providerAuthState({ environmentId, input: { instanceId } }),
  );
  const auth = query.data;
  const { active, signedIn } = resolveProviderSignInState({
    provider,
    auth,
    queryError: query.error,
  });
  const isDiscovering =
    provider !== undefined && !signedIn && !query.error && auth?.methods === undefined;
  // A failed attempt may list no methods; the Account row still offers its next action.
  const canAuthenticate =
    (auth?.methods?.length ?? 0) > 0 ||
    auth?.phase === "failed" ||
    provider?.auth.refusal !== undefined;

  return (
    <>
      <WizardPanel className="min-h-72">
        <SettingsGroup variant="plain">
          {provider && (canAuthenticate || signedIn) ? (
            <ProviderAuthenticationSection
              key={`${environmentId}:${instanceId}`}
              environmentId={environmentId}
              environmentLabel={environmentLabel}
              instanceId={instanceId}
              provider={{
                ...provider,
                setup: {
                  ...provider.setup,
                  canInstall: provider.setup?.canInstall ?? false,
                  canAuthenticate,
                },
              }}
              readOnly={false}
            />
          ) : (
            <SettingsRow
              title="Account"
              description={
                isDiscovering ? (
                  "Discovering sign-in methods…"
                ) : provider === undefined && !query.error ? (
                  // The machine has not listed the new provider: its state is unknown, not absent.
                  <span role="status">
                    {tx(
                      "Waiting for {environmentLabel} to report this provider. Its sign-in state is not known yet.",
                      { environmentLabel },
                    )}
                  </span>
                ) : query.error ? (
                  // Unread is unknown: say so with the machine, then what went wrong.
                  <span role="status">
                    {tx("Could not read the sign-in state on {environmentLabel}.", {
                      environmentLabel,
                    })}{" "}
                    {query.error}
                  </span>
                ) : (
                  (auth?.message ??
                  "No in-app sign-in advertised. Follow the provider's docs to finish setup.")
                )
              }
              control={
                isDiscovering ? (
                  <Button disabled size="sm" variant="outline">
                    {tx("Sign in")}
                  </Button>
                ) : provider?.setup?.documentationUrl ? (
                  <Button
                    size="sm"
                    variant="outline"
                    render={
                      <a href={provider.setup.documentationUrl} target="_blank" rel="noreferrer" />
                    }
                  >
                    {tx("Open docs")}
                  </Button>
                ) : undefined
              }
            />
          )}
        </SettingsGroup>
      </WizardPanel>
      <WizardFooter
        leading={
          signedIn ? undefined : (
            <p className="max-w-prose text-xs text-muted-foreground" data-skip-explanation>
              {tx(
                "Skip keeps this provider on {environmentLabel} without a sign-in. It cannot run threads there until you sign in under Settings > Providers.",
                { environmentLabel },
              )}
            </p>
          )
        }
      >
        <Button
          size="sm"
          variant={signedIn ? "default" : "outline"}
          disabled={active}
          onClick={onFinish}
        >
          {signedIn ? tx("Done") : tx("Skip for now")}
        </Button>
      </WizardFooter>
    </>
  );
}
