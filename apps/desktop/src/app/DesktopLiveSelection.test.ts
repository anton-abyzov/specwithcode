import { it, expect, vi } from "vite-plus/test";
import { sendSelection } from "./DesktopLiveSelection.ts";

it("keeps local credentials and questions on the host and discards non-member responses", async () => {
  const q = {
    engine: "typesafe" as const,
    request: "larger",
    controls: [{ id: "0000BBCCEE22", name: "zoom in" }],
  };
  const place = (host: string) => ({ proof: "fixture", httpBaseUrl: new URL("http://" + host) });
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ id: "FAKE" }));
  const signal = new AbortController().signal;
  expect(await sendSelection(place("example.org"), "token", q, signal, send)).toBeNull();
  expect(await sendSelection(place("127.0.0.1"), "token", q, AbortSignal.abort(), send)).toBeNull();
  expect(send).not.toHaveBeenCalled();
  expect(await sendSelection(place("127.0.0.1"), "token", q, signal, send)).toBeNull();
  expect(send.mock.calls[0]?.[1]?.redirect).toBe("error");
  const host = place("127.0.0.1");
  const id = q.controls[0]!.id;
  for (const body of [
    "bad",
    " ".repeat(129) + JSON.stringify({ id }),
    JSON.stringify({ id, action: "press" }),
  ]) {
    send.mockResolvedValueOnce(new Response(body));
    expect(await sendSelection(host, "token", q, signal, send)).toBeNull();
  }
  send.mockResolvedValueOnce(Response.json({ id }));
  expect(await sendSelection(host, "token", q, signal, send)).toBe(id);
});
