// The composer model chip with two Claude Code instances on one machine (increment 1798).
// Before 1798 the default instance drew a "CL" corner badge that read as another provider.
// Query: ?theme=light|dark. verify.mjs screenshots both chips and their accessible names.
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { ProviderModelPicker } from "../../src/components/chat/ProviderModelPicker";
import { deriveProviderInstanceEntries } from "../../src/providerInstances";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const MODELS = [
  { slug: "claude-fable-5-2", name: "Fable 5.2", isCustom: false, capabilities: null },
];
const provider = (
  instanceId: string,
  displayName: string,
  status: "authenticated" | "unauthenticated",
): ServerProvider =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status },
    checkedAt: "2026-12-11T15:30:00.000Z",
    models: MODELS,
    slashCommands: [],
    skills: [],
    setup: { canAuthenticate: true, canInstall: false },
  }) as ServerProvider;

function Chip(props: { caption: string; selected: string; workSignedIn: boolean }) {
  const entries = deriveProviderInstanceEntries([
    provider("claudeAgent", "Claude", props.workSignedIn ? "unauthenticated" : "authenticated"),
    provider(
      "claude_work",
      "Claude Work",
      props.workSignedIn ? "authenticated" : "unauthenticated",
    ),
  ]);
  const ref = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  useEffect(() => {
    setName(ref.current?.querySelector("button[aria-label]")?.getAttribute("aria-label") ?? "");
  }, []);
  return (
    <div className="flex flex-col gap-2" data-fixture-chip="">
      <div className="text-xs font-medium text-muted-foreground">{props.caption}</div>
      <div ref={ref} className="flex items-center w-[220px] rounded-full border bg-card px-2 py-1">
        <ProviderModelPicker
          activeInstanceId={ProviderInstanceId.make(props.selected)}
          model="claude-fable-5-2"
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={
            new Map(
              entries.map((entry) => [
                entry.instanceId,
                MODELS.map(({ slug, name }) => ({ slug, name })),
              ]),
            )
          }
          triggerParts={{ provider: "", model: "Fable 5.2" }}
          onInstanceModelChange={() => undefined}
        />
      </div>
      <div className="text-xs text-foreground/80" data-fixture-name="">
        Accessible name: {name}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <div className="flex w-[520px] flex-col gap-6 p-6">
    <Chip
      caption="Default Claude Code instance (a second one exists)"
      selected="claudeAgent"
      workSignedIn={false}
    />
    <Chip caption='Second instance "Claude Work"' selected="claude_work" workSignedIn />
  </div>,
);
