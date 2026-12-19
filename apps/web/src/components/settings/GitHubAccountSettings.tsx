import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import type { EnvironmentId, SourceControlProviderAuth } from "@specweave-studio/contracts";
import { EyeIcon, EyeOffIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import {
  groupGitHubAccounts,
  nextGitHubHosts,
  repositoryTarget,
  type GitHubHostChange,
  type GitHubHostGroup,
} from "./GitHubAccountSettings.logic";
import { useGitHubCredentialCardAvailable } from "./GitHubCredentialCard";
import { redactedPlaceholder } from "./RedactedSensitiveText";

/** Sentinel select value for "follow gh's active login"; logins never contain spaces. */
const ACTIVE_ACCOUNT = "active gh account";

/**
 * A login, blurred like RedactedSensitiveText until the panel reveals it. Plain text, not a
 * button, so it can sit inside select options; one panel toggle reveals every login.
 */
function RedactedLogin(props: {
  readonly account: string;
  readonly revealed: boolean;
  /** Distinguishes hidden logins from each other for a screen reader, e.g. "Account 2". */
  readonly label?: string;
}) {
  const tx = useTx();
  return props.revealed ? (
    <span className="min-w-0 truncate font-mono text-2xs">{props.account}</span>
  ) : (
    <span className="min-w-0 truncate font-mono text-2xs">
      <span className="select-none blur-xs" aria-hidden>
        {redactedPlaceholder(props.account)}
      </span>
      <span className="sr-only">{props.label ?? tx("Hidden account")}</span>
    </span>
  );
}

/**
 * Per-host GitHub choices for one environment: turn a host off, or pin which of the
 * logins `gh` holds is used instead of its active one. Changes save immediately.
 */
export function GitHubAccountSettings({
  environmentId,
  environmentLabel = "the server host",
  auth,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string;
  readonly auth: SourceControlProviderAuth;
  readonly onSaved: () => void;
}) {
  const tx = useTx();
  const hosts = useEnvironmentSettings(environmentId, (settings) => settings.github.hosts);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save GitHub account settings",
  });
  const [saving, setSaving] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const groups = groupGitHubAccounts(auth.accounts ?? [], hosts);
  const signInAvailable = useGitHubCredentialCardAvailable(environmentId);

  const save = async (host: string, change: GitHubHostChange) => {
    setSaving(true);
    try {
      const result = await updateSettings({
        environmentId,
        input: { patch: { github: { hosts: nextGitHubHosts(hosts, host, change) } } },
      });
      if (result._tag === "Success") onSaved();
      return result._tag === "Success";
    } finally {
      setSaving(false);
    }
  };

  if (groups.length === 0) {
    return (
      <p className="text-xs text-muted-foreground">
        {renderRich(
          tx(
            signInAvailable
              ? "Sign in above, or with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works."
              : "Sign in with {code} on {environmentLabel}, then rescan to choose accounts here. A saved token above also works.",
          ),
          {
            code: <code className="rounded bg-muted px-1 py-px text-2xs">gh auth login</code>,
            environmentLabel: environmentLabel,
          },
        )}
      </p>
    );
  }

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
          {renderRich(tx("Choose which {code} login each GitHub host uses, or turn a host off."), {
            code: <code className="rounded bg-muted px-1 py-px text-2xs">gh</code>,
          })}
        </p>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          onClick={() => setRevealed((current) => !current)}
          aria-label={revealed ? tx("Hide GitHub accounts") : tx("Reveal GitHub accounts")}
          aria-pressed={revealed}
        >
          {revealed ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      </div>
      {groups.map((group) => {
        const choice = hosts[group.host];
        const enabled = choice?.enabled ?? true;
        const stalePin =
          choice?.account !== undefined && !group.selectable.includes(choice.account);
        const pinned = choice?.account !== undefined && !stalePin ? choice.account : ACTIVE_ACCOUNT;
        return (
          <div key={group.host} className="grid gap-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 space-y-0.5">
                <span className="text-xs font-medium text-foreground">{group.host}</span>
                {group.selectable.length === 1 && group.selectable[0] !== undefined ? (
                  <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                    <span>{tx("Signed in as")}</span>
                    <RedactedLogin revealed={revealed} account={group.selectable[0]} />
                  </p>
                ) : null}
              </div>
              <Switch
                checked={enabled}
                disabled={saving}
                aria-label={`Use GitHub on ${group.host}`}
                onCheckedChange={(checked) => void save(group.host, { enabled: checked })}
              />
            </div>
            {group.selectable.length > 1 ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">{tx("Account")}</span>
                <div className="w-64 max-w-full">
                  <Select
                    value={pinned}
                    disabled={saving || !enabled}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      void save(group.host, {
                        account: value === ACTIVE_ACCOUNT ? null : value,
                      });
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={`GitHub account for ${group.host}`}>
                      <SelectValue>
                        {(value: string) =>
                          value === ACTIVE_ACCOUNT ? (
                            <span className="flex min-w-0 items-center gap-1">
                              {renderRich(tx("Active gh account{value}"), {
                                value: group.activeAccount ? (
                                  <>
                                    (
                                    <RedactedLogin
                                      revealed={revealed}
                                      account={group.activeAccount}
                                    />
                                    )
                                  </>
                                ) : null,
                              })}
                            </span>
                          ) : (
                            <RedactedLogin revealed={revealed} account={value} />
                          )
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup align="end" alignItemWithTrigger={false}>
                      <SelectItem value={ACTIVE_ACCOUNT}>
                        <span className="flex min-w-0 items-center gap-1">
                          {renderRich(tx("Active gh account{value}"), {
                            value: group.activeAccount ? (
                              <>
                                (<RedactedLogin revealed={revealed} account={group.activeAccount} />
                                )
                              </>
                            ) : null,
                          })}
                        </span>
                      </SelectItem>
                      {group.selectable.map((account, index) => (
                        <SelectItem key={account} value={account}>
                          <RedactedLogin
                            revealed={revealed}
                            account={account}
                            label={`Account ${index + 1}`}
                          />
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              </div>
            ) : null}
            <RepositoryAccountRules
              group={group}
              rules={choice?.repositoryAccounts ?? {}}
              enabled={enabled}
              saving={saving}
              revealed={revealed}
              save={(rule) => save(group.host, { rule })}
            />
            {stalePin ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-warning-foreground">
                  {tx("The chosen login is no longer signed in, so the active gh login is used.")}
                </p>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void save(group.host, { account: null })}
                >
                  {tx("Use active login")}
                </Button>
              </div>
            ) : null}
            {group.broken.map((entry) => (
              <p
                key={entry.account}
                className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground"
              >
                <RedactedLogin revealed={revealed} account={entry.account} />
                <span>
                  {renderRich(tx("can't be used: {value}"), {
                    value: entry.error ?? tx("gh reports this login as invalid."),
                  })}
                </span>
              </p>
            ))}
            {group.environmentVariable ? (
              <p className="text-xs text-warning-foreground">
                {renderRich(
                  tx(
                    "{environmentVariable} is set on the server, so it overrides the host default. Repository rules still apply.",
                  ),
                  { environmentVariable: group.environmentVariable },
                )}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function RepositoryAccountRules({
  group,
  rules,
  enabled,
  saving,
  revealed,
  save,
}: {
  readonly group: GitHubHostGroup;
  readonly rules: Readonly<Record<string, string>>;
  readonly enabled: boolean;
  readonly saving: boolean;
  readonly revealed: boolean;
  readonly save: (rule: NonNullable<GitHubHostChange["rule"]>) => Promise<boolean>;
}) {
  const tx = useTx();
  const [input, setInput] = useState("");
  const [login, setLogin] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const target = repositoryTarget(input);
  const selected = login && group.selectable.includes(login) ? login : null;
  const entries = Object.entries(rules).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length && !group.selectable.length) return null;
  const submit = async (rule: NonNullable<GitHubHostChange["rule"]>) => {
    const ok = await save(rule);
    setFailed(!ok);
    if (ok && rule.login !== null) {
      setInput("");
      setLogin(null);
    }
  };
  return (
    <div className="grid min-w-0 gap-2 rounded-lg border border-border p-3">
      <div className="grid gap-1">
        <span className="text-xs font-medium">{tx("Repository accounts")}</span>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {tx(
            "Use owner/repo for one repository or owner/* for all its repositories. A repository rule takes priority across all worktrees.",
          )}
        </p>
      </div>
      {entries.map(([key, account]) => (
        <div key={key} className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
          <code className="min-w-0 flex-1 break-all">{key}</code>
          <RedactedLogin revealed={revealed} account={account} />
          {!group.selectable.some((value) => value.toLowerCase() === account.toLowerCase()) ? (
            <span className="text-warning-foreground">{tx("Login unavailable")}</span>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={saving}
            aria-label={tx("Remove rule for {target}", { target: key })}
            onClick={() => void submit({ target: key, login: null })}
          >
            {tx("Remove")}
          </Button>
        </div>
      ))}
      {group.selectable.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Input
            size="sm"
            font="mono"
            className="min-w-32 flex-1"
            aria-label={tx("Repository or owner")}
            placeholder="owner/repo"
            value={input}
            disabled={saving || !enabled}
            onChange={(event) => setInput(event.target.value)}
            aria-invalid={!!input.trim() && !target}
          />
          <Select
            value={selected}
            disabled={saving || !enabled}
            onValueChange={(value) => setLogin(value)}
          >
            <SelectTrigger
              size="sm"
              className="w-auto max-w-full"
              aria-label={tx("Repository account")}
            >
              <SelectValue placeholder={tx("Choose login")}>
                {(value: string | null) =>
                  value ? <RedactedLogin revealed={revealed} account={value} /> : tx("Choose login")
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {group.selectable.map((account, index) => (
                <SelectItem key={account} value={account}>
                  <RedactedLogin
                    revealed={revealed}
                    account={account}
                    label={tx("Account {number}", { number: index + 1 })}
                  />
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving || !enabled || !target || !selected || rules[target] === selected}
            onClick={() => {
              if (target && selected) void submit({ target, login: selected });
            }}
          >
            {target && rules[target] ? tx("Update rule") : tx("Add rule")}
          </Button>
        </div>
      ) : null}
      {input.trim() && !target ? (
        <p className="text-xs text-muted-foreground">
          {tx("Enter owner/repo or owner/* without a URL.")}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {tx("Could not save this rule. Try again.")}
        </p>
      ) : null}
    </div>
  );
}
