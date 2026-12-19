import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import type { LiveAgentConfig } from "@specweave-studio/shared/liveAgent/protocol";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type RefObject } from "react";

import { useTx } from "../../i18n";
import { usePrimaryEnvironment } from "../../state/environments";
import {
  MODEL_ROLE_SHORT,
  SAFETY_CHECK_ROLE_SHORT,
  claudeModelLabel,
  deciderTitle,
  friendlyModel,
} from "../settings/liveAgentDeciderText";
import type { HandsBridge } from "../settings/liveAgentBridge";
import { rememberSettingsOpener } from "../settings/settingsReturnFocus";
import { handsSettingsLocation } from "../settings/settingsScopeNavigation";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuSeparator } from "../ui/menu";

/** Where each entry lands in Settings > Models > Tracks: the row that changes it. */
export function liveAgentSettingsTarget(
  what: "model" | "check" | "all",
  config: Pick<LiveAgentConfig, "provider"> | null,
  planChecked: boolean,
): string {
  if (what === "check") return "live-agent-decider";
  if (what === "all" || config === null) return "live-agent";
  if (config.provider === "anthropic") return "live-agent-claude";
  if (config.provider === "codex-plan")
    return planChecked ? "live-agent-plan" : "live-agent-provider";
  return config.provider === "openai" ? "live-agent-model" : "live-agent-provider";
}

/**
 * The Persi Jarvis button's own menu (right-click, or the context-menu key while it has focus):
 * the model that picks each step and the check that rates each step, each with what is chosen now
 * and a way to change it in Settings. The settings are read when the menu opens, never to draw
 * the button; nothing here starts a session, checks the ChatGPT plan or changes a setting.
 * The button is recorded as the Settings opener, so closing Settings returns focus to it.
 */
export function SidebarHandsMenu({
  bridge,
  anchor,
  open,
  onOpenChange,
}: {
  bridge: HandsBridge;
  anchor: RefObject<HTMLButtonElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const tx = useTx();
  const navigate = useNavigate();
  // Persi Jarvis settings belong to this Mac: the link names it, so Settings never opens on
  // another machine or a project scope remembered from earlier, where these rows are not shown.
  const thisMac = usePrimaryEnvironment()?.environmentId ?? null;
  const [config, setConfig] = useState<LiveAgentConfig | "failed" | null>(null);
  useEffect(() => {
    if (!open) return;
    let current = true;
    void bridge.getConfig().then(
      (result) => {
        if (current) setConfig(result.ok ? result.value : "failed");
      },
      () => {
        if (current) setConfig("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [open, bridge]);
  const saved = config === "failed" ? null : config;
  const now = (value: string | null, role: string) =>
    value === null
      ? config === "failed"
        ? `${tx("Couldn’t read the setting")} · ${role}`
        : `${tx("Reading…")} · ${role}`
      : `${value} · ${role}`;
  const model = saved
    ? !saved.model
      ? tx("Not chosen yet")
      : saved.provider === "codex-plan"
        ? tx("{model} on your ChatGPT plan", { model: friendlyModel(saved.model) })
        : saved.provider === "anthropic"
          ? claudeModelLabel(saved, tx)
          : friendlyModel(saved.model)
    : null;
  // OpenAI Decisions with no OpenAI key anywhere: nothing can start until one is added.
  const noKey =
    saved?.decider === "openai-decisions" &&
    saved.hasDecisionsKey !== true &&
    !(saved.provider === "openai" && saved.hasKey);
  const check = saved
    ? noKey
      ? tx("{check}, no key saved", { check: deciderTitle(saved.decider, tx) })
      : deciderTitle(saved.decider, tx)
    : null;
  const go = (what: "model" | "check" | "all") => {
    const hash = liveAgentSettingsTarget(what, saved, typeof bridge.planStatus === "function");
    // Settings returns focus to its opener: record the button, not a menu row, even when the
    // menu was opened by right-click and the button never had focus.
    rememberSettingsOpener(anchor.current);
    anchor.current?.focus({ preventScroll: true });
    onOpenChange(false);
    const where = handsSettingsLocation(thisMac);
    void navigate({
      to: where.to,
      search: where.search as never,
      hash,
      state: { settingsTargetHighlight: true },
    });
  };
  return (
    <Menu modal={false} open={open} onOpenChange={(next) => onOpenChange(next)}>
      <MenuPopup
        anchor={anchor}
        side="top"
        align="end"
        width="lg"
        finalFocus={(interaction) => (interaction === "keyboard" ? anchor.current : false)}
      >
        <MenuGroup>
          <MenuGroupLabel>{LIVE_AGENT_NAME}</MenuGroupLabel>
          <MenuItem data-hands-menu="model" onClick={() => go("model")}>
            <span className="grid min-w-0 gap-0.5">
              <span>{tx("Change model…")}</span>
              <span className="text-xs text-muted-foreground">
                {now(model, tx(MODEL_ROLE_SHORT))}
              </span>
            </span>
          </MenuItem>
          <MenuItem data-hands-menu="check" onClick={() => go("check")}>
            <span className="grid min-w-0 gap-0.5">
              <span>{tx("Change action risk check…")}</span>
              <span className="text-xs text-muted-foreground">
                {now(check, tx(SAFETY_CHECK_ROLE_SHORT))}
              </span>
            </span>
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem data-hands-menu="all" onClick={() => go("all")}>
          {tx("All {name} settings", { name: LIVE_AGENT_NAME })}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
