// Headless fixture: the production Project settings > Models page over
// fictional machines. Query:
//   ?case=follows    a project with nothing of its own on three machines
//   ?case=owns       its own Daily track on four of six machines and its own
//                    reviewer order on two; the global review switch differs
//   ?case=onemodel   One model mode
//   ?case=personal   the personal assistant (no automatic review row)
//   ?theme=light|dark
import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { createRoot } from "react-dom/client";

import { ProjectModelsTab } from "~/components/studio/ProjectModelsTab";
import { TooltipProvider } from "~/components/ui/tooltip";
import { fixture, fixtureMachine } from "./stubs";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const view = params.get("case") ?? "follows";
const now = new Date().toISOString();

function provider(
  id: string,
  driver: string,
  name: string,
  models: ReadonlyArray<readonly [string, string]>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    displayName: name,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: now,
    version: null,
    models: models.map(([slug, label]) => ({
      slug,
      name: label,
      isCustom: false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
  };
}
const providers = [
  provider("claudeAgent", "claudeAgent", "Claude Code", [
    ["claude-opus-5-5", "Claude Opus 5.5"],
    ["claude-sonnet-5-5", "Claude Sonnet 5.5"],
    ["claude-fable-5-2", "Claude Fable 5.2"],
  ]),
  provider("gemini", "acpRegistry", "Gemini CLI", [["gemini-4-neon", "Gemini 4 Neon"]]),
  provider("muse", "muse", "Muse Code", [["muse-wonder-full-1.0", "Muse Wonder Full 1.0"]]),
];
const sel = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const opus = sel("claudeAgent", "claude-opus-5-5");
const sonnet = sel("claudeAgent", "claude-sonnet-5-5");
const fable = sel("claudeAgent", "claude-fable-5-2");
const neon = sel("gemini", "gemini-4-neon");
const wonder = sel("muse", "muse-wonder-full-1.0");

const review = (autoOnFeatureComplete: boolean) => ({
  ...DEFAULT_SERVER_SETTINGS.adversarialReview,
  reviewers: [neon, wonder, opus],
  autoOnFeatureComplete,
});
const global = (auto: boolean, mode: "tracks" | "model" = "tracks") => ({
  threadModelMode: mode,
  modelLanes: { routine: [opus, neon, wonder], complex: [fable, neon, opus] },
  adversarialReview: review(auto),
});
const machine = (label: string, auto: boolean, own?: Record<string, unknown>) =>
  fixtureMachine(label, providers, { global: global(auto) as never, own: own as never });

const dailyOwn = { modelLanes: { routine: [opus, sonnet] } };
const cases: Record<string, () => ReturnType<typeof fixtureMachine>[]> = {
  follows: () => ["Desk Mac", "Mini", "Tower"].map((label) => machine(label, true)),
  owns: () => [
    machine("Desk Mac", true, { ...dailyOwn, adversarialReview: { reviewers: [neon, opus] } }),
    machine("Mini", true, { ...dailyOwn, adversarialReview: { reviewers: [neon, opus] } }),
    machine("Rack", false, dailyOwn),
    machine("Laptop", false, dailyOwn),
    machine("Tower", false),
    machine("Old Mac", false),
  ],
  onemodel: () => [
    fixtureMachine("Desk Mac", providers, { global: global(false, "model") as never }),
  ],
  personal: () => [machine("Desk Mac", false)],
};
fixture.set((cases[view] ?? cases.follows!)());
Object.assign(window, { fixtureMachines: fixture.machines, fixtureWrites: fixture.writes });

const Row = (props: { label: string; value: string }) => (
  <div className="rounded-xl border border-border/60 px-3 py-2.5">
    <h3 className="text-sm font-medium text-foreground">{props.label}</h3>
    <p className="pt-0.5 text-xs text-muted-foreground">{props.value}</p>
  </div>
);

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <main className="flex min-h-screen items-start justify-center bg-black/30 px-3 py-6 sm:py-10">
      <div
        role="dialog"
        aria-label="Project settings"
        className="w-full max-w-2xl rounded-2xl border border-border bg-popover p-4 text-popover-foreground shadow-lg"
      >
        <h1 className="pb-3 text-xl font-semibold">Models</h1>
        <ProjectModelsTab
          personal={view === "personal"}
          disabled={false}
          coordinator={
            <Row
              label={view === "personal" ? "Persi's model" : "Coordinator model"}
              value="Claude Opus 5.5 · Medium"
            />
          }
          worker={
            <Row
              label={
                view === "personal"
                  ? "Recommended model for topics"
                  : "Recommended model for threads"
              }
              value="Claude Opus 5.5"
            />
          }
          onOpenGlobal={(shared) =>
            Object.assign(window, { fixtureOpenedGlobal: shared ? "shared" : "models" })
          }
        />
      </div>
    </main>
  </TooltipProvider>,
);
