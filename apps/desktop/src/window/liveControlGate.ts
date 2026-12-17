import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";

type Overlay = "controls" | "display" | "agent";

/** One held-input record as the person is shown it; its identity is what an acknowledgement names. */
export interface HeldWarning {
  /** `key:<code>` or `button:<name>`; empty when what is held is unknown. */
  readonly held: readonly string[];
}

/** Said while Ask Persi may have left a key or mouse button held. */
export const HELD_WARNING = `A key or mouse button ${LIVE_AGENT_NAME} pressed may still be held. Press and release it on this Mac, then try again.`;

/**
 * The main process owns admission to Live Control, remote input and computer
 * use. Reserve a controller synchronously, before any permissions or IPC can
 * yield to a new session. No renderer can grant itself a turn.
 *
 * `agent` (Ask Persi) is exclusive like `controls`, and stricter: it is
 * refused while a device views this Mac, a view is still opening or tearing
 * down, and while it runs no new viewer, remote controller or agent computer
 * action is admitted. Every check and reservation here is synchronous, so the
 * two start orders cannot interleave.
 */
class LiveControlGate {
  private overlay: Overlay | null = null;
  private remoteControllers = 0;
  private agents = 0;
  private viewers = 0;
  private readonly agentListeners = new Set<() => void>();
  /**
   * Set when Ask Persi exited while a key or button it pressed may still be down (H3). No
   * controller, Live Control, project call or computer action is admitted while it is set. Every
   * start path only reads it; `acknowledgeHeldWarning` is the one place that clears it.
   */
  private held: HeldWarning | null = null;

  /** What Ask Persi may have left held, or null. A copy: reading it never clears anything. */
  get releasePending(): readonly string[] | null {
    return this.held ? [...this.held.held] : null;
  }

  /** The warning to show the person, or null. Pass it back to `acknowledgeHeldWarning`. */
  heldWarning(): HeldWarning | null {
    return this.held;
  }

  /**
   * H3: the only function that clears the held-input record. `shown` must be the warning the
   * person on this Mac acknowledged in the held-input prompt (`askHeldRelease`); a record made
   * or widened after it was shown is a different object and stays. Returns whether it cleared.
   */
  acknowledgeHeldWarning(shown: HeldWarning): boolean {
    if (this.held === null || this.held !== shown) return false;
    this.held = null;
    return true;
  }

  get active(): boolean {
    return this.overlay !== null;
  }

  get displayingCall(): boolean {
    return this.overlay === "display";
  }

  /** Ask Persi holds the gate, from before its helper starts until the helper exited. */
  get agentRunning(): boolean {
    return this.overlay === "agent";
  }

  /** A device views this Mac, counting a view still opening and one still tearing down. */
  get viewing(): boolean {
    return this.viewers !== 0;
  }

  /** Read immediately after a refused agent reservation, before any owner can change. */
  get agentBlocker() {
    if (this.overlay === "controls") return "live_control_on" as const;
    if (this.overlay === "display") return "project_call_on" as const;
    if (this.remoteControllers) return "remote_control" as const;
    if (this.viewers) return "remote_view" as const;
    if (this.agents) return "computer_action_on" as const;
    return "gate_busy" as const;
  }

  begin(kind: Overlay = "controls"): boolean {
    if (this.held !== null) return false;
    if (this.active || this.remoteControllers !== 0) return false;
    if (kind !== "display" && this.agents !== 0) return false;
    if (kind === "agent" && this.viewers !== 0) return false;
    this.overlay = kind;
    if (kind === "agent") this.agentChanged();
    return true;
  }

  /** `mayBeHeld`: Ask Persi exited without proving its keys and buttons were released. */
  end(mayBeHeld?: readonly string[] | null): void {
    const wasAgent = this.overlay === "agent";
    // A new record is a new object, so a prompt shown for an older one cannot lift it.
    if (wasAgent && mayBeHeld)
      this.held = Object.freeze({
        held: Object.freeze([...new Set([...(this.held?.held ?? []), ...mayBeHeld])]),
      });
    this.overlay = null;
    if (wasAgent) this.agentChanged();
  }

  /**
   * Called after Ask Persi takes or gives back the gate, so screen sharing can tell its server
   * that this Mac is busy for viewers. Returns the unsubscribe.
   */
  onAgentChange(listener: () => void): () => void {
    this.agentListeners.add(listener);
    return () => {
      this.agentListeners.delete(listener);
    };
  }

  private agentChanged(): void {
    // A copy: a listener that subscribes another while it runs never runs that one now.
    for (const listener of Array.from(this.agentListeners)) {
      try {
        listener();
      } catch {
        // A listener's failure never changes who holds the gate.
      }
    }
  }

  /** A remote helper can outlive its start call. Release only once, after its last event. */
  reserveController(): (() => void) | null {
    if (this.active || this.held !== null) return null;
    this.remoteControllers++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.remoteControllers--;
    };
  }

  /**
   * A device viewing this Mac takes this when its session opens and before anything awaits, and
   * gives it back once the session and its helpers are gone. Null while Ask Persi runs.
   */
  admitViewer(): (() => void) | null {
    if (this.overlay === "agent") return null;
    this.viewers++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.viewers--;
    };
  }

  async withAgent<T>(run: () => Promise<T>): Promise<T> {
    // A project call only displays text. It has no selection channel or actuator.
    if (this.overlay === "controls")
      throw new Error("Stop Live Control on this Mac before using computer controls.");
    if (this.overlay === "agent")
      throw new Error(`Stop ${LIVE_AGENT_NAME} on this Mac before using computer controls.`);
    if (this.held !== null) throw new Error(HELD_WARNING);
    this.agents++;
    try {
      return await run();
    } finally {
      this.agents--;
    }
  }
}

export const liveControlGate = new LiveControlGate();
