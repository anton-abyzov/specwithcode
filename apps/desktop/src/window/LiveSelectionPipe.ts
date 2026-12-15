// @effect-diagnostics nodeBuiltinImport:off -- The anonymous descriptor from Node child_process is a duplex stream.
import {
  LIVE_SELECTION_MAX_BYTES,
  LIVE_SELECTION_TIMEOUT_MS,
  type LiveSelection,
  liveRecord,
  offeredID,
  parseLiveSelection,
} from "@specweave-studio/shared/liveSelection";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as NodeStream from "node:stream";

export type SelectControl = (q: LiveSelection, signal: AbortSignal) => Promise<string | null>;
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

// One anonymous duplex socket inherited by the helper, distinct from its EOF pipe.
// No renderer IPC, request dispatch by name, or arbitrary actions in either direction.
export function attachSelectionPipe(socket: NodeStream.Duplex, ask: SelectControl) {
  let buffer = Buffer.alloc(0);
  let closed = false;
  let last = 0;
  let pending: AbortController | undefined;
  function close() {
    if (closed) return;
    closed = true;
    pending?.abort();
    pending = undefined;
    buffer = Buffer.alloc(0);
    socket.destroy();
  }
  function frame(line: Buffer) {
    const value = Option.getOrNull(decode(line.toString("utf8")));
    if (!liveRecord(value)) return close();
    if (Object.keys(value).length === 1 && value.cancel === last) {
      pending?.abort();
      pending = undefined;
      return;
    }
    const n = value.n;
    const question = parseLiveSelection(value.question);
    if (
      Object.keys(value).length !== 2 ||
      typeof n !== "number" ||
      !Number.isSafeInteger(n) ||
      n <= last ||
      !question ||
      pending
    )
      return close();
    last = n;
    const controller = new AbortController();
    pending = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(LIVE_SELECTION_TIMEOUT_MS + 800),
    ]);
    const reply = (id: unknown) => {
      if (closed || pending !== controller || controller.signal.aborted) return;
      pending = undefined;
      socket.write(encode({ n, id: signal.aborted ? null : offeredID(question, id) }) + "\n");
    };
    signal.addEventListener("abort", () => reply(null), { once: true });
    void ask(question, signal).then(reply, () => reply(null));
  }
  socket.on("error", close);
  socket.on("close", close);
  socket.on("end", close);
  socket.on("data", (chunk: Buffer) => {
    if (closed) return;
    if (buffer.length + chunk.length > LIVE_SELECTION_MAX_BYTES) return close();
    buffer = Buffer.concat([buffer, chunk]);
    let end: number;
    while ((end = buffer.indexOf(10)) !== -1) {
      const line = buffer.subarray(0, end);
      buffer = buffer.subarray(end + 1);
      frame(line);
    }
  });
  return close;
}
