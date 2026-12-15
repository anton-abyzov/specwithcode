import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";

type Overlay = "controls" | "display" | "agent";

/**
 * The main process owns admission to Live Control, remote input and computer
 * use. Reserve a controller synchronously, before any permissions or IPC can
 * yield to a new session. No renderer can grant itself a turn.
 *
 * `agent` (Persi Hands) is exclusive like `controls`, and stricter: it is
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

  get active(): boolean {
    return this.overlay !== null;
  }

  get displayingCall(): boolean {
    return this.overlay === "display";
  }

  /** Persi Hands holds the gate, from before its helper starts until the helper exited. */
  get agentRunning(): boolean {
    return this.overlay === "agent";
  }

  /** A device views this Mac, counting a view still opening and one still tearing down. */
  get viewing(): boolean {
    return this.viewers !== 0;
  }

  begin(kind: Overlay = "controls"): boolean {
    if (this.active || this.remoteControllers !== 0) return false;
    if (kind !== "display" && this.agents !== 0) return false;
    if (kind === "agent" && this.viewers !== 0) return false;
    this.overlay = kind;
    if (kind === "agent") this.agentChanged();
    return true;
  }

  end(): void {
    const wasAgent = this.overlay === "agent";
    this.overlay = null;
    if (wasAgent) this.agentChanged();
  }

  /**
   * Called after Persi Hands takes or gives back the gate, so screen sharing can tell its server
   * that this Mac is busy for viewers. Returns the unsubscribe.
   */
  onAgentChange(listener: () => void): () => void {
    this.agentListeners.add(listener);
    return () => {
      this.agentListeners.delete(listener);
    };
  }

  private agentChanged(): void {
    for (const listener of [...this.agentListeners]) {
      try {
        listener();
      } catch {
        // A listener's failure never changes who holds the gate.
      }
    }
  }

  /** A remote helper can outlive its start call. Release only once, after its last event. */
  reserveController(): (() => void) | null {
    if (this.active) return null;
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
   * gives it back once the session and its helpers are gone. Null while Persi Hands runs.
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
    this.agents++;
    try {
      return await run();
    } finally {
      this.agents--;
    }
  }
}

export const liveControlGate = new LiveControlGate();
