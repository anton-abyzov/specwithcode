// @effect-diagnostics nodeBuiltinImport:off -- The anonymous descriptor from Node child_process is a duplex stream.
import * as NodeStream from "node:stream";
import { expect, it, vi } from "vite-plus/test";
import { attachSelectionPipe, type SelectControl } from "./LiveSelectionPipe.ts";

const id = "AABBCC000001";
const question = { engine: "typesafe", request: "magnify", controls: [{ id, name: "zoom in" }] };
const frame = (n: number) => JSON.stringify({ n, question }) + "\n";
function tunnel(ask: SelectControl) {
  const reply = Promise.withResolvers<string>();
  const socket = new NodeStream.Duplex({
    read() {},
    write(chunk, _encoding, cb) {
      reply.resolve(String(chunk));
      cb();
    },
  });
  const close = attachSelectionPipe(socket, ask);
  return {
    reply: reply.promise,
    send: (chunk: string) => socket.emit("data", Buffer.from(chunk)),
    socket,
    close,
  };
}
it("reassembles a split request, filters foreign answers and closes on replay", async () => {
  const ask = vi.fn<SelectControl>().mockResolvedValue("stale");
  const t = tunnel(ask);
  const query = frame(1);
  t.send(query.slice(0, 14));
  t.send(query.slice(14));
  expect(await t.reply).toBe('{"n":1,"id":null}\n');
  t.send(query);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(t.socket.destroyed).toBe(true);
});
it("revokes an in-flight decision on cancellation and discards late replies after replacement", async () => {
  const first = Promise.withResolvers<string>();
  const ask = vi
    .fn<SelectControl>()
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue(id);
  const t = tunnel(ask);
  t.send(frame(1));
  t.send('{"cancel":1}\n' + frame(2));
  first.resolve(id);
  expect(ask.mock.calls[0]?.[1].aborted).toBe(true);
  expect(await t.reply).toBe('{"n":2,"id":"' + id + '"}\n');
  t.close();
});
it("ends a busy or oversized channel without issuing a second request", () => {
  const ask = vi.fn<SelectControl>().mockImplementation(() => new Promise(() => {}));
  const t = tunnel(ask);
  t.send(frame(1) + frame(2));
  expect(ask.mock.calls[0]?.[1].aborted).toBe(true);
  const second = tunnel(ask);
  second.send("x".repeat(8193));
  expect(second.socket.destroyed).toBe(true);
  expect(ask).toHaveBeenCalledTimes(1);
});
