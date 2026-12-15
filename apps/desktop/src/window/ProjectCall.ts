// @effect-diagnostics nodeBuiltinImport:off -- Private local child descriptor. No network listener.
// @effect-diagnostics globalTimers:off -- Bound startup even when a native executable hangs.
import type * as NodeStream from "node:stream";
import * as Schema from "effect/Schema";
import { openCallDisplay } from "./LiveControl.ts";

export const projectCallIdentity = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
});
export const projectCallFrame = Schema.Struct({
  id: projectCallIdentity.fields.id,
  phase: Schema.Literals([
    "connecting",
    "listening",
    "transcribing",
    "thinking",
    "speaking",
    "muted",
  ]),
  caption: Schema.String.check(Schema.isMaxLength(140)),
});

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

type Display = {
  readonly owner: number;
  readonly identity: typeof projectCallIdentity.Type;
  readonly controller: AbortController;
  readonly onStop: () => void;
  socket?: NodeStream.Duplex;
};

// Only one local project call owns the status display. No message, waveform,
// credential, AX result or decision can come back through the status channel.
export class ProjectCall {
  private live: Display | undefined;

  get active() {
    return this.live !== undefined;
  }

  owns(owner: number, id: string) {
    return this.live?.owner === owner && this.live.identity.id === id;
  }

  dispose() {
    const session = this.live;
    if (!session) return;
    this.end(session.owner);
    session.onStop();
  }

  async begin(
    host: Parameters<typeof openCallDisplay>[0],
    owner: number,
    identity: typeof projectCallIdentity.Type,
    onStop: () => void,
  ) {
    if (this.live) throw new Error("End the current project call first.");
    const session: Display = { owner, identity, onStop, controller: new AbortController() };
    this.live = session;
    let opened = false;
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => finish(false), 30_000);
        const finish = (ok: boolean) => {
          clearTimeout(timeout);
          if (ok) {
            opened = true;
            resolve();
          } else
            reject(new Error("Could not open the project call. Close Live Control and try again."));
        };
        session.controller.signal.addEventListener("abort", () => finish(false), { once: true });
        void openCallDisplay(host, {
          signal: session.controller.signal,
          attach: (socket) => {
            if (this.live !== session) return;
            session.socket = socket;
            socket.once("data", (ready: Buffer) => {
              if (ready.length !== 1 || ready[0] !== 1 || this.live !== session)
                return finish(false);
              finish(true);
            });
            this.update(owner, { id: identity.id, phase: "connecting", caption: "" });
          },
          closed: () => {
            if (this.live !== session) return;
            this.live = undefined;
            if (!opened) finish(false);
            else onStop();
          },
        }).catch(() => finish(false));
      });
      if (this.live !== session) throw new Error("The project call ended.");
    } catch (error) {
      if (this.live === session) this.end(owner);
      throw error;
    }
  }

  update(owner: number, frame: typeof projectCallFrame.Type) {
    const session = this.live;
    if (session?.owner !== owner || session.identity.id !== frame.id || !session.socket) return;
    session.socket.write(
      encode({
        // Swift's JSONDecoder rejects unpaired UTF-16 code units, even when escaped.
        project: session.identity.name.toWellFormed(),
        phase: frame.phase,
        caption: frame.caption.toWellFormed(),
      }) + "\n",
    );
  }

  end(owner: number) {
    if (this.live?.owner !== owner) return;
    const session = this.live;
    this.live = undefined;
    session.controller.abort();
  }
}
