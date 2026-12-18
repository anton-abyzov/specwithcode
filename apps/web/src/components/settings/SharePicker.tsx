import { MonitorIcon } from "lucide-react";
import {
  LIVE_AGENT_SHARE_SCREEN,
  sameLiveAgentShare,
  type LiveAgentShare,
  type LiveAgentShareableApp,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useTx } from "../../i18n";
import {
  Select,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectPopup,
  SelectTrigger,
} from "../ui/select";
import { listShareableApps, type HandsBridge } from "./liveAgentBridge";

/**
 * What Persi Jarvis shares: the whole screen or one open app. The setup summary and Settings both
 * show it. A choice takes effect on save; the server then asks to agree again, because consent
 * names what is shared. The recipients stay as they are.
 */
export function SharePicker({
  bridge,
  share,
  busy,
  choose,
}: {
  bridge: HandsBridge;
  share: LiveAgentShare;
  busy: boolean;
  choose: (value: LiveAgentShare) => void;
}) {
  const tx = useTx();
  const ticket = useRef(0);
  const [apps, setApps] = useState<readonly LiveAgentShareableApp[] | null>(null);
  const refresh = useCallback(async () => {
    const id = ++ticket.current;
    const result = await listShareableApps(bridge);
    if (id === ticket.current) setApps(result);
  }, [bridge]);
  useEffect(() => {
    if (share.kind === "app") void refresh();
    return () => {
      ++ticket.current;
    };
  }, [share.kind, refresh]);

  // Base UI keeps these objects in memory. Only opaque indices enter the DOM, never an app path.
  const rows = useMemo(
    () =>
      (apps ?? []).map(({ icon, bundleId, name, path }) => ({
        icon,
        value: { kind: "app" as const, bundleId, name, path },
      })),
    [apps],
  );
  const current = rows.find((row) => sameLiveAgentShare(row.value, share));
  const choice = share.kind === "app" ? tx("Only {app}", { app: share.name }) : tx("Whole screen");
  const missing = share.kind === "app" && !current;
  const badge = (icon?: string | null) =>
    icon ? (
      <img src={icon} alt="" className="size-4 shrink-0" />
    ) : (
      <MonitorIcon className="size-4" aria-hidden />
    );
  return (
    <div className="grid w-fit max-w-36 gap-1">
      <Select<LiveAgentShare>
        disabled={busy}
        value={share}
        isItemEqualToValue={sameLiveAgentShare}
        itemToStringValue={(value) =>
          value.kind === "screen"
            ? "screen"
            : String(rows.findIndex((row) => sameLiveAgentShare(row.value, value)))
        }
        itemToStringLabel={(value) => (value.kind === "app" ? value.name : tx("Whole screen"))}
        onOpenChange={(open) => {
          if (open) void refresh();
        }}
        onValueChange={(value) => {
          if (value && !sameLiveAgentShare(value, share)) choose(value);
        }}
      >
        <SelectTrigger
          size="sm"
          className="w-auto min-w-0 max-w-36"
          aria-label={tx("What leaves this Mac: {choice}", { choice })}
        >
          {badge(current?.icon)}
          <span className="truncate">{choice}</span>
        </SelectTrigger>
        <SelectPopup align="end" matchTriggerWidth={false} className="max-w-72">
          <SelectItem value={LIVE_AGENT_SHARE_SCREEN}>{tx("Whole screen")}</SelectItem>
          <SelectGroup>
            <SelectGroupLabel>{tx("Only one app")}</SelectGroupLabel>
            {missing && (
              <SelectItem value={share}>
                {badge()}
                {share.name}
              </SelectItem>
            )}
            {rows.map(({ value, icon }) => (
              <SelectItem key={value.bundleId + value.path} value={value}>
                {badge(icon)}
                <span className="truncate">{value.name}</span>
              </SelectItem>
            ))}
          </SelectGroup>
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {tx("Open an app to see it here.")}
          </p>
        </SelectPopup>
      </Select>
      {missing && apps && (
        <p aria-live="polite" className="wrap-anywhere text-xs text-muted-foreground">
          {tx("{app} isn't open right now.", { app: share.name })}
        </p>
      )}
    </div>
  );
}
