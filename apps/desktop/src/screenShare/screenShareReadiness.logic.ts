/**
 * What this Mac still needs before a device can view and control it (1519),
 * checked here and told to this machine's own server in the app's status.
 * The server repeats it only to a person's approved device, which shows the
 * person what to do at this Mac. States only: nothing here grants anything.
 *
 * macOS keeps its permission list where no app can read it, so a switch that
 * reads as on but belongs to another build cannot be seen. The one hint: the
 * app writes down the version on which it last saw control allowed. Refused
 * now, after it was allowed on another version, the switch may be stale.
 */
import type {
  ScreenShareControlBlock,
  ScreenShareControlList,
  ScreenShareReadiness,
} from "@specweave-studio/contracts";

/** How often the app checks again on its own while nothing else asks. */
export const READINESS_EVERY_MS = 30_000;

export interface ScreenShareReadinessDeps {
  readonly screenRecording: () => boolean;
  /** Checks control afresh: why it cannot work, or null when it can. */
  readonly control: () => Promise<ScreenShareControlBlock | null>;
  readonly controlList: ScreenShareControlList;
  /** This app's version. */
  readonly version: string;
  /** The note kept next to the app's other state; null when there is none. */
  readonly readNote: () => ReadinessNote | null;
  /** Writes the note; null removes it. */
  readonly writeNote: (note: ReadinessNote | null) => void;
  /** Whether sharing is on here: the notice after an update is only for a Mac that shares. */
  readonly enabled: () => boolean;
  /**
   * Control was allowed on an earlier version and is refused on this one.
   * Called once per version, to tell the person here quietly.
   */
  readonly lostAfterUpdate: () => void;
  readonly after: (ms: number, run: () => void) => () => void;
  /** Called when what the app would report changed. */
  readonly changed: () => void;
}

/** The version control was last seen allowed on, and the version the person was last told on. */
export interface ReadinessNote {
  readonly allowedOn: string;
  readonly noticedOn?: string;
}

const same = (a: ScreenShareReadiness | undefined, b: ScreenShareReadiness) =>
  a !== undefined &&
  a.screenRecording === b.screenRecording &&
  a.control === b.control &&
  a.controlList === b.controlList &&
  a.controlWasAllowed === b.controlWasAllowed;

export class ScreenShareReadinessTracker {
  private latest: ScreenShareReadiness | undefined;
  private cancel: (() => void) | null = null;
  private running = false;
  /** Bumped by each start, so a chain from before a stop and start arms nothing. */
  private generation = 0;
  private checking: Promise<ScreenShareReadiness> | null = null;
  private readonly deps: ScreenShareReadinessDeps;

  constructor(deps: ScreenShareReadinessDeps) {
    this.deps = deps;
  }

  /** The last reading; undefined before the first check ends. */
  current(): ScreenShareReadiness | undefined {
    return this.latest;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    const tick = () => {
      // A check that was under way when the tracker stopped, or that a later start
      // replaced, arms nothing: one chain at a time.
      if (!this.running || generation !== this.generation) return;
      this.cancel = this.deps.after(READINESS_EVERY_MS, () => {
        void this.check().finally(tick);
      });
    };
    void this.check().finally(tick);
  }

  stop(): void {
    this.running = false;
    this.cancel?.();
    this.cancel = null;
  }

  /** Checks now; one check at a time. Tells `changed` when the reading moved. */
  check(): Promise<ScreenShareReadiness> {
    this.checking ??= this.read().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async read(): Promise<ScreenShareReadiness> {
    const { deps } = this;
    const control = await deps.control().catch((): ScreenShareControlBlock => "accessibility");
    let note: ReadinessNote | null = null;
    let lost = false;
    try {
      note = deps.readNote();
      if (control === null && note?.allowedOn !== deps.version) {
        note = { allowedOn: deps.version };
        deps.writeNote(note);
      }
      // Refused on the version it was allowed on: someone turned it off here, not
      // an update. Forgotten, so the next update is not blamed for it.
      if (control === "accessibility" && note?.allowedOn === deps.version) {
        note = null;
        deps.writeNote(null);
      }
      lost = control === "accessibility" && note !== null && note.allowedOn !== deps.version;
      if (lost && note !== null && note.noticedOn !== deps.version && deps.enabled()) {
        note = { ...note, noticedOn: deps.version };
        deps.writeNote(note);
        deps.lostAfterUpdate();
      }
    } catch {
      // A note that cannot be read or written only loses the hint.
    }
    const next: ScreenShareReadiness = {
      screenRecording: deps.screenRecording(),
      control,
      controlList: deps.controlList,
      controlWasAllowed: lost,
    };
    if (!same(this.latest, next)) {
      this.latest = next;
      deps.changed();
    }
    return next;
  }
}

const isVersion = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 40;

/** The note, as read from its file; anything else is no note. */
export const parseReadinessNote = (text: string | null): ReadinessNote | null => {
  if (text === null) return null;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (!isVersion(parsed.allowedOn)) return null;
    return isVersion(parsed.noticedOn)
      ? { allowedOn: parsed.allowedOn, noticedOn: parsed.noticedOn }
      : { allowedOn: parsed.allowedOn };
  } catch {
    return null;
  }
};
