// @vitest-environment jsdom

/**
 * The "Switched model" row after a limit fallback names the limit (1579):
 * "claude-fable-5-2 limit until Dec 5" when Fable's reset is read, and
 * nothing extra after a person's own model change.
 */
import {
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// The draft store first: loading lib/utils first meets an import cycle.
import "../../composerDraftStore";
import { SameProviderSwitchRow } from "./V2LifecycleRow";

const now = Date.parse("2026-11-30T19:30:00.000Z");
const claudeId = ProviderInstanceId.make("claudeAgent");
const FABLE = "claude-fable-5-2";
const OPUS = "claude-opus-5-5";

function claude(fableResetsAt: string | null): ServerProvider {
  return {
    instanceId: claudeId,
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(now).toISOString(),
    version: null,
    models: [OPUS, FABLE].map((slug) => ({
      slug,
      name: slug,
      isCustom: false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows:
        fableResetsAt === null
          ? []
          : [
              {
                id: "seven_day_fable",
                kind: "weekly",
                label: "Weekly · Fable",
                usedPercent: 100,
                resetsAt: fableResetsAt,
                modelScope: "fable",
              },
            ],
    },
  } as ServerProvider;
}

function render(messageId: string, provider: ServerProvider): string {
  let renderer: ReactTestRenderer | undefined;
  act(() => {
    renderer = create(
      <SameProviderSwitchRow
        change={{
          runId: RunId.make("r2"),
          messageId: messageId as never,
          instanceId: claudeId,
          fromModel: FABLE,
          toModel: OPUS,
        }}
        providerStatuses={[provider]}
      />,
    );
  });
  const note = renderer!.root.findAll((node) => node.props["data-limit-switch-note"] !== undefined);
  const text = note.length === 0 ? "" : note[0]!.children.flat(Infinity).join("");
  act(() => renderer!.unmount());
  return text;
}

describe("the Switched model row after a limit (1579)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(now);
  });
  afterEach(() => vi.useRealTimers());

  it("names the limit and its reset after a limit fallback", () => {
    expect(render("limit-fallback:t1:r1", claude("2026-12-05T13:00:00.000Z"))).toMatch(
      /^· .+ limit until Dec 5$/,
    );
  });

  it("names the limit alone when no reset is read", () => {
    expect(render("limit-fallback:t1:r1", claude(null))).toMatch(/^· .+ limit$/);
  });

  it("adds nothing after a person's own change", () => {
    expect(render("message:person:t1", claude("2026-12-05T13:00:00.000Z"))).toBe("");
  });
});
