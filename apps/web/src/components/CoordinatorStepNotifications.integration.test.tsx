// @vitest-environment jsdom
import { RegistryContext } from "@effect/atom-react";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "@specweave-studio/client-runtime/connection";
import type { RpcSession } from "@specweave-studio/client-runtime/rpc";
import {
  COORDINATOR_STEP_BATCH_SIZE,
  EnvironmentId,
  ProjectId,
  type ProjectCoordinatorMessagesInput,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { projectWorkspace } from "../studio/projectWorkspace";
import { useCoordinatorMessages } from "../studio/useCoordinatorMessages";
import { CoordinatorStepNotifications } from "./CoordinatorStepNotifications";

const environmentId = EnvironmentId.make("local");
const projects = Array.from({ length: COORDINATOR_STEP_BATCH_SIZE + 1 }, (_, index) => ({
  id: ProjectId.make(`project-${String(index).padStart(3, "0")}`),
  environmentId,
  workspaceSettings: { logicalProject: { id: String(index) } },
}));
const last = projects.at(-1)!.id;
let linked = projects;
const reads: ProjectCoordinatorMessagesInput[] = [];

// Substitute only the connection and presentation. The workspace, atom family,
// query subscriptions and both foreground and background timers are real.
vi.mock("../connection/runtime", () => ({
  connectionAtomRuntime: Atom.runtime(
    Layer.effect(
      EnvironmentRegistry.EnvironmentRegistry,
      Effect.gen(function* () {
        const state = yield* SubscriptionRef.make<SupervisorConnectionState>({
          ...AVAILABLE_CONNECTION_STATE,
          desired: true,
          network: "online",
          phase: "connected",
        });
        const client = {
          [WS_METHODS.projectsCoordinatorMessages]: (input: ProjectCoordinatorMessagesInput) =>
            Effect.sync(() => {
              reads.push(input);
              return { messages: [], otherSteps: [] };
            }),
        };
        const session = yield* SubscriptionRef.make(
          Option.some({ client } as unknown as RpcSession),
        );
        const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
          target: new PrimaryConnectionTarget({
            environmentId,
            label: "Local",
            httpBaseUrl: "https://local.test",
            wsBaseUrl: "wss://local.test",
          }),
          state,
          session,
          prepared: yield* SubscriptionRef.make(Option.none<PreparedConnection>()),
          connect: Effect.void,
          disconnect: Effect.void,
          retryNow: Effect.void,
        });
        type Registry = EnvironmentRegistry.EnvironmentRegistry["Service"];
        const run: Registry["run"] = (_, effect) =>
          Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
        const followStream: Registry["followStream"] = (_, stream) =>
          Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
        return EnvironmentRegistry.EnvironmentRegistry.of({ run, followStream } as Registry);
      }),
    ),
  ),
}));
vi.mock("../state/entities", () => ({ useProjects: () => linked }));
vi.mock("../state/environments", () => ({
  useConnectedEnvironmentIds: () => [environmentId],
  useEnvironmentIds: () => [environmentId],
  usePrimaryEnvironmentId: () => environmentId,
  useUnreachableEnvironmentIds: () => [],
}));
vi.mock("../hooks/useOpenChat", () => ({ useOpenChat: () => vi.fn() }));
vi.mock("../hooks/useSettings", () => ({ getClientSettings: vi.fn() }));
vi.mock("../i18n", () => ({ useTx: () => vi.fn() }));
vi.mock("../lib/backgroundActivityReporter", () => ({ backgroundActivityClientId: vi.fn() }));
vi.mock("../notificationConnection", () => ({ notificationsConnected: vi.fn() }));
vi.mock("../notificationHistory", () => ({ deliverNotificationOnce: vi.fn() }));
vi.mock("../notificationProjectScope", () => ({ projectAlertsAllowedHere: vi.fn() }));
vi.mock("../notificationTarget", () => ({}));
vi.mock("../studio/machineIdentity", () => ({ useMachineIdentities: () => vi.fn() }));
vi.mock("../threadNotifications", () => ({}));
vi.mock("./ui/toast", () => ({ toastManager: {} }));

function Conversation() {
  useCoordinatorMessages({ environmentId, projectId: last, enabled: true });
  return null;
}

it("shares a singleton with the conversation across visibility changes and regroups at the batch limit", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  const registry = AtomRegistry.make();
  const lookups = vi.spyOn(projectWorkspace, "coordinatorMessages");
  const root = createRoot(document.createElement("div"));
  const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const render = async () =>
    act(async () => {
      root.render(
        <RegistryContext.Provider value={registry}>
          <CoordinatorStepNotifications environmentId={environmentId} />
          <Conversation />
        </RegistryContext.Provider>,
      );
    });
  const change = async (state: DocumentVisibilityState) =>
    act(async () => {
      visible.mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    });
  const advance = async (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const take = () =>
    reads
      .splice(0)
      .map(({ projectId, otherStepProjectIds }) => [projectId, ...(otherStepProjectIds ?? [])]);
  const ids = projects.map((project) => project.id);
  const initial = [ids.slice(0, -1), [last]];
  try {
    await render();
    const mounted = take();
    expect(mounted).toHaveLength(2);
    expect(mounted).toEqual(expect.arrayContaining(initial));
    // Each lookup serializes its complete request. Followers share the leader's key.
    expect(lookups.mock.calls.filter(([target]) => target.input.otherStepProjectIds)).toHaveLength(
      1,
    );
    await change("hidden");
    await advance(45_000);
    expect(take()).toEqual([]);
    await change("visible");
    const resumed = take();
    expect(resumed).toHaveLength(2);
    expect(resumed).toEqual(expect.arrayContaining(initial));
    linked = projects.slice(1);
    await render();
    expect(take()).toEqual([ids.slice(1)]);
    await advance(10_000);
    const next = take();
    expect(next).toHaveLength(2);
    expect(next).toEqual(expect.arrayContaining([ids.slice(1), [last]]));
  } finally {
    await act(async () => root.unmount());
    registry.dispose();
    lookups.mockRestore();
    visible.mockRestore();
    linked = projects;
    reads.length = 0;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
