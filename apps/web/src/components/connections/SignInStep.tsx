import { useState } from "react";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import type { SignInCommand } from "./addServer.logic";
import { toolLabels } from "./toolLabels";

/** The same instructions in a server's details and after a guided add. */
export function SignInStep({
  server,
  browser,
  machines,
  details = false,
}: {
  readonly server?: string | undefined;
  readonly browser?: boolean;
  readonly details?: boolean;
  readonly machines: ReadonlyArray<{
    readonly id: string;
    readonly machine: string;
    readonly commands: ReadonlyArray<SignInCommand>;
  }>;
}) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  if (!machines.some((entry) => entry.commands.length)) return null;
  const copy = (id: string, command: string) =>
    void writeTextToClipboard(command).then(
      () => setCopied(id),
      () => setCopied(null),
    );
  const lines =
    !details || open ? (
      <ul className="space-y-2 [overflow-wrap:anywhere]">
        {machines.flatMap(({ id, machine, commands }) =>
          commands.map(({ tool, command }) => {
            const key = `${id}:${tool}:${command}`;
            return (
              <li
                key={key}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm"
                data-testid="sign-in-command"
              >
                <span className="min-w-24 font-medium">{toolLabels[tool]}</span>
                {command === null ? (
                  <>
                    <span className="text-muted-foreground">{machine}</span>
                    <span>
                      {tx("Copilot asks you to sign in the first time a thread uses it.")}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-muted-foreground">
                      {tool === "gemini"
                        ? tx("In Gemini CLI on {machine}, type", { machine })
                        : tx("In a terminal on {machine}, run", { machine })}
                    </span>
                    <code className="min-w-0 rounded-sm bg-muted px-1.5 py-0.5 text-xs">
                      {command}
                    </code>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`${tx("Copy")}: ${command}, ${machine}`}
                      onClick={() => copy(key, command)}
                    >
                      {copied === key ? tx("Copied") : tx("Copy")}
                    </Button>
                  </>
                )}
              </li>
            );
          }),
        )}
      </ul>
    ) : null;
  if (details)
    return (
      <details
        onToggle={(event) => setOpen(event.currentTarget.open)}
        className="w-full min-w-0"
        data-testid="sign-in-step"
      >
        <summary className="cursor-pointer py-1.5 text-sm font-medium">
          {tx("Sign in once")}
        </summary>
        {lines}
      </details>
    );
  return (
    <div
      className="space-y-2 rounded-lg border border-border/60 px-3 py-2"
      data-testid="sign-in-step"
    >
      <h4 className="text-sm font-medium">{tx("Sign in once")}</h4>
      {server ? (
        <p className="text-xs text-muted-foreground">
          {browser
            ? tx(
                "{server} opens a browser window to sign in. Persi cannot see whether you are signed in, so it does not guess.",
                { server },
              )
            : tx(
                "If {server} asks for sign-in, do it once in each tool. Persi cannot see whether you are signed in, so it does not guess.",
                { server },
              )}
        </p>
      ) : null}
      {lines}
      <p className="text-xs text-muted-foreground">
        {tx("Tools pick the change up when they next start.")}
      </p>
    </div>
  );
}
