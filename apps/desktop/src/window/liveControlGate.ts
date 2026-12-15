/**
 * The main process owns admission to Live Control, remote input and computer
 * use. Reserve a controller synchronously, before any permissions or IPC can
 * yield to a new session. No renderer can grant itself a turn.
 */
class LiveControlGate {
  private overlay: "controls" | "display" | null = null;
  private remoteControllers = 0;
  private agents = 0;

  get active(): boolean {
    return this.overlay !== null;
  }

  get displayingCall(): boolean {
    return this.overlay === "display";
  }

  begin(kind: "controls" | "display" = "controls"): boolean {
    if (this.active || this.remoteControllers !== 0) return false;
    if (kind === "controls" && this.agents !== 0) return false;
    this.overlay = kind;
    return true;
  }

  end(): void {
    this.overlay = null;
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

  async withAgent<T>(run: () => Promise<T>): Promise<T> {
    // A project call only displays text. It has no selection channel or actuator.
    if (this.overlay === "controls")
      throw new Error("Stop Live Control on this Mac before using computer controls.");
    this.agents++;
    try {
      return await run();
    } finally {
      this.agents--;
    }
  }
}

export const liveControlGate = new LiveControlGate();
