import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import type { ModEntry } from "@specweave-studio/contracts";
import {
  GaugeIcon,
  InboxIcon,
  ChartNoAxesColumnIcon,
  SunriseIcon,
  TimerIcon,
  PuzzleIcon,
} from "lucide-react";
import { useTx } from "../../i18n";
import { useModsStore } from "../../mods/modsStore";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";

export function StarterMod({
  mod,
  canWrite,
  busy,
  onReview,
  onDisable,
}: {
  mod: ModEntry;
  canWrite: boolean;
  busy: boolean;
  onReview: () => void;
  onDisable: () => void;
}) {
  const tx = useTx();
  const items = new Map([
    [
      "quota-gauge",
      {
        icon: GaugeIcon,
        title: tx("Quota gauge"),
        detail: tx(
          "See usage and reset times by provider. The fullest limit appears in the sidebar.",
        ),
      },
    ],
    [
      "needs-me",
      {
        icon: InboxIcon,
        title: tx("Needs me"),
        detail: tx("Open waiting sessions from a sidebar count and see what each one needs."),
      },
    ],
    [
      "pr-radar",
      {
        icon: PullRequestGlyph.pullRequest,
        title: tx("PR radar"),
        detail: tx("Review linked pull requests in one pane, with failing checks first."),
      },
    ],
    [
      "headroom",
      {
        icon: ChartNoAxesColumnIcon,
        title: tx("Headroom"),
        detail: tx("Compare signed-in providers by how much usage they have left."),
      },
    ],
    [
      "morning-brief",
      {
        icon: SunriseIcon,
        title: tx("Morning brief"),
        detail: tx(
          "Catch up on waiting sessions, failed checks, blocked tasks and usage in one pane.",
        ),
      },
    ],
    [
      "focus-timer",
      {
        icon: TimerIcon,
        title: tx("Focus timer"),
        detail: tx("Start a 25-minute focus session and track the time left in the sidebar."),
      },
    ],
  ]);
  const {
    icon: Icon,
    title,
    detail,
  } = items.get(mod.name) ?? { icon: PuzzleIcon, title: mod.name, detail: mod.description };
  const ready = useModsStore((state) =>
    state.commands.some((item) => item.mod === mod.name && item.name === mod.name),
  );
  const error = useModsStore((state) => state.errors[mod.name]);
  const running = mod.status === "approved";
  return (
    <div
      id={`mod-${mod.name}`}
      className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-medium">{title}</h3>
        {running && !error && <Badge variant="success">{tx("Running")}</Badge>}
        {mod.status === "changed" && <Badge variant="warning">{tx("Changed, paused")}</Badge>}
        {mod.status === "disabled" && <Badge variant="secondary">{tx("Off")}</Badge>}
      </div>
      <p className="grow text-sm text-muted-foreground">{detail}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <code className="text-xs text-muted-foreground">{mod.name}</code>
        <div className="flex gap-2">
          {running && ready && (
            <Button
              size="compact"
              onClick={() => useModsStore.getState().channels[mod.name]?.runCommand(mod.name)}
            >
              {tx("Open")}
            </Button>
          )}
          {canWrite && (
            <Button
              size="compact"
              variant="outline"
              disabled={busy}
              onClick={running ? onDisable : onReview}
            >
              {running ? tx("Turn off") : mod.status === "disabled" ? tx("Turn on") : tx("Review")}
            </Button>
          )}
        </div>
      </div>
      {running && error && <p className="text-xs text-destructive-foreground">{error}</p>}
    </div>
  );
}

// Static text only. Never interpolate data from a remote host into an agent prompt.
const example = `mod.json
{"name":"my-panel","version":"1.0.0","main":"./register.js","permissions":[]}

register.js
export function register(on) {
  on("app.start", ($, e, next) => {
    $.command.register({ name: "my-panel", description: "Open my panel" });
    return next(e);
  });
  on("command.run", { name: "my-panel" }, ($) =>
    $.ui.open({ id: "panel", title: "My panel" }));
  on("ui.render", { component: "Pane", requestId: "panel" }, () =>
    h("Text", {}, "Hello from my panel"));
}`;

export function ModTemplate() {
  const tx = useTx();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <div className="space-y-2">
      <p>
        {tx(
          "Copy this example into a folder named my-panel, or paste it into chat and describe what you want to change.",
        )}
      </p>
      <Button size="compact" variant="outline" onClick={() => copyToClipboard(example)}>
        {isCopied ? tx("Copied") : tx("Copy example")}
      </Button>
      <pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">{example}</pre>
    </div>
  );
}
