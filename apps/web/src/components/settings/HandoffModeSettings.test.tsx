import { DEFAULT_HANDOFF_CONFIG, EnvironmentId } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { HandoffModeSettingsView } from "./HandoffModeSettings";

const render = (props: Partial<Parameters<typeof HandoffModeSettingsView>[0]>) =>
  renderToStaticMarkup(
    <HandoffModeSettingsView
      snapshot={{
        environmentId: EnvironmentId.make("env-m1"),
        machineLabel: "M1",
        config: DEFAULT_HANDOFF_CONFIG,
        projectModes: {},
        threads: [],
        incoming: [],
        pausedSince: null,
        machineRun: null,
      }}
      destinations={[]}
      pending={false}
      error={null}
      onConfig={() => {}}
      onProjectMode={() => {}}
      onHandOffMachine={() => {}}
      {...props}
    />,
  );

describe("sleep and silence start nothing (1390 AC-36)", () => {
  // Class names hold "disabled:" variants; only attributes count here.
  const withSnapshot = (
    config: Partial<typeof DEFAULT_HANDOFF_CONFIG>,
    pendingDisarm?: ReadonlyArray<{
      environmentId: EnvironmentId;
      machineLabel: string;
      since: string;
    }>,
  ) =>
    render({
      snapshot: {
        environmentId: EnvironmentId.make("env-m1"),
        machineLabel: "M1",
        config: { ...DEFAULT_HANDOFF_CONFIG, ...config },
        projectModes: {},
        threads: [],
        incoming: [],
        pausedSince: null,
        machineRun: null,
        ...(pendingDisarm === undefined ? {} : { pendingDisarm }),
      },
    }).replace(/ class="[^"]*"/g, "");

  it("offers no lid-close or silence start, whatever an earlier version saved", () => {
    const html = withSnapshot({
      sleepTarget: EnvironmentId.make("env-ms"),
      sleepTrigger: "always",
      graceMinutes: 10,
      autoTakeoverMinutes: 15,
      bringBack: "auto-on-power",
    });
    expect(html).not.toContain("Leave automatically when the lid closes");
    expect(html).not.toContain("Grace time");
    expect(html).not.toContain("Continue automatically when a machine stops answering");
    expect(html).not.toContain("Automatic takeover");
    expect(html).not.toContain('id="away-sleep-trigger"');
    expect(html).not.toContain("Also used when this machine sleeps");
    // Bringing work back is not a start: the wake card choice stays.
    expect(html).toContain('aria-label="When this machine wakes"');
    expect(html).toContain("After you left with Away. Ask shows one button to bring it back.");
    expect(html).not.toContain("\u2014");
  });

  it("offers only wake choices a Leave honours, showing a saved automatic return as Ask", () => {
    const html = withSnapshot({
      sleepTarget: EnvironmentId.make("env-ms"),
      bringBack: "auto-on-power",
    });
    expect(html).not.toContain("Bring back automatically on power");
    expect(html).toMatch(/aria-label="When this machine wakes"[^>]*>[\s\S]*?>Ask</);
    const manual = withSnapshot({ sleepTarget: EnvironmentId.make("env-ms"), bringBack: "manual" });
    expect(manual).toMatch(/aria-label="When this machine wakes"[^>]*>[\s\S]*?>Do nothing</);
  });

  const GUARANTEE = "Closing the lid moves nothing.";
  const UNKNOWN =
    "This machine has not confirmed yet that closing the lid moves nothing. Another machine may still continue a thread when this one goes quiet. This copy pauses when that can happen.";

  it("promises nothing about the lid when the server cannot say what other machines do", () => {
    const html = withSnapshot({});
    expect(html).not.toContain(GUARANTEE);
    expect(html).toContain(UNKNOWN);
    expect(html).toContain('role="status"');
  });

  it("promises nothing about the lid while a machine has not confirmed", () => {
    const html = withSnapshot({}, [
      {
        environmentId: EnvironmentId.make("env-m3"),
        machineLabel: "M3",
        since: "2026-11-19T10:00:00.000Z",
      },
    ]);
    expect(html).not.toContain(GUARANTEE);
    expect(html).not.toContain(UNKNOWN);
    expect(html).toContain(
      "M3 may still run an older version that continues a thread when this machine goes quiet. Until it confirms, such a thread pauses here. Update M3 to end this.",
    );
  });

  it("says closing the lid moves nothing once every machine confirmed", () => {
    const html = withSnapshot({}, []);
    expect(html).toContain(
      "Where Away sends your threads, routines and coordinators when you leave this machine. Closing the lid moves nothing.",
    );
    expect(html).not.toContain(UNKNOWN);
    expect(html).not.toContain('role="status"');
  });

});
