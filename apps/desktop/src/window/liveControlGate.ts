/**
 * The main process owns admission to Live Control, remote input and computer
 * use. Reserve a controller synchronously, before any permissions or IPC can
 * yield to a new session. No renderer can grant itself a turn.
 */
class LiveControlGate {
  private live = false;
  private controllers = 0;

  get active(): boolean {
    return this.live;
  }

  begin(): boolean {
    if (this.live || this.controllers !== 0) return false;
    this.live = true;
    return true;
  }

  end(): void {
    this.live = false;
  }

  /** A remote helper can outlive its start call. Release only once, after its last event. */
  reserveController(): (() => void) | null {
    if (this.live) return null;
    this.controllers++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.controllers--;
    };
  }

  async withAgent<T>(run: () => Promise<T>): Promise<T> {
    const release = this.reserveController();
    if (!release) throw new Error("Stop Live Control on this Mac before using computer controls.");
    try {
      return await run();
    } finally {
      release();
    }
  }
}

export const liveControlGate = new LiveControlGate();
