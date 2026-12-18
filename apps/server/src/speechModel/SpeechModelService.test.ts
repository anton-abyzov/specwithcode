// @effect-diagnostics nodeBuiltinImport:off -- The test damages real files the service downloaded.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import { LiveAgentLocalSpeech } from "../liveAgent/LiveAgentLocalSpeech.ts";
import * as SpeechModelService from "./SpeechModelService.ts";
import { SPEECH_MODEL_LOAD_FAILED_MARKER, type SpeechModelAsset } from "./speechModelDownload.ts";

const CHUNK = 16 * 1024;
const DATA = Buffer.alloc(4 * CHUNK, 7);
const TOKENS = Buffer.from("hello 0\nworld 1\n");
const sha256 = (data: Uint8Array) => NodeCrypto.createHash("sha256").update(data).digest("hex");
const ASSETS: ReadonlyArray<SpeechModelAsset> = [
  { file: "encoder.onnx", bytes: DATA.byteLength, sha256: sha256(DATA), urls: ["https://m/e"] },
  { file: "tokens.txt", bytes: TOKENS.byteLength, sha256: sha256(TOKENS), urls: ["https://m/t"] },
];
const SERVED: Record<string, Buffer> = { "https://m/e": DATA, "https://m/t": TOKENS };

let root = "";
let runtime: ManagedRuntime.ManagedRuntime<SpeechModelService.SpeechModelService, never>;

/** Local speech is on and the host can run it, unless a test says otherwise. */
const start = (
  fetch: typeof globalThis.fetch,
  offer: { readonly localSpeech?: boolean; readonly supportedHost?: boolean } = {},
) => {
  runtime = ManagedRuntime.make(
    SpeechModelService.layerWith({
      assets: ASSETS,
      fetch,
      freeBytes: async () => 2 ** 40,
      supportedHost: offer.supportedHost ?? true,
    }).pipe(
      Layer.provideMerge(Layer.succeed(LiveAgentLocalSpeech, offer.localSpeech ?? true)),
      Layer.provideMerge(ServerConfig.layerTest(root, root)),
      Layer.provideMerge(NodeServices.layer),
    ),
  ) as never;
};
const call = <A>(
  pick: (service: SpeechModelService.SpeechModelService["Service"]) => Effect.Effect<A>,
) => runtime.runPromise(Effect.flatMap(SpeechModelService.SpeechModelService, pick));
const status = () => call((service) => service.status);

beforeEach(async () => {
  root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "speech-model-service-"));
});
afterEach(async () => {
  await runtime?.dispose();
  await NodeFSP.rm(root, { recursive: true, force: true });
});

const served = () =>
  vi.fn(async (input: string | URL | Request) => new Response(SERVED[String(input)]!));

describe("SpeechModelService", () => {
  it("refuses to download or verify while local speech is off or the host cannot run it", async () => {
    for (const offer of [{ localSpeech: false }, { supportedHost: false }]) {
      const fetch = served();
      start(fetch as unknown as typeof globalThis.fetch, offer);
      const unavailable = {
        state: "failed",
        receivedBytes: 0,
        error: {
          code: "unavailable",
          message: "The local speech model is not available on this computer.",
        },
      };
      expect(await call((s) => s.download), JSON.stringify(offer)).toMatchObject(unavailable);
      expect(await call((s) => s.verify)).toMatchObject(unavailable);
      expect(fetch).not.toHaveBeenCalled();
      const { directory } = await status();
      await expect(NodeFSP.stat(directory)).rejects.toThrow();
      // A folder left behind can still be removed.
      await NodeFSP.mkdir(directory, { recursive: true });
      await NodeFSP.writeFile(NodePath.join(directory, "encoder.onnx.partial"), "x");
      expect((await status()).receivedBytes).toBe(1);
      expect(await call((s) => s.remove)).toMatchObject(unavailable);
      await expect(NodeFSP.stat(directory)).rejects.toThrow();
      await runtime.dispose();
    }
  });

  it("runs one download per server and reports ready with this machine's folder", async () => {
    const fetch = served();
    start(fetch as unknown as typeof globalThis.fetch);
    await Promise.all([call((s) => s.download), call((s) => s.download)]);
    await vi.waitFor(async () => expect((await status()).state).toBe("ready"));
    expect(fetch).toHaveBeenCalledTimes(ASSETS.length);
    expect(await status()).toEqual({
      model: "parakeet-v3",
      state: "ready",
      receivedBytes: DATA.byteLength + TOKENS.byteLength,
      totalBytes: DATA.byteLength + TOKENS.byteLength,
      directory: NodePath.join(root, "voice", "parakeet-tdt-0.6b-v3-int8"),
      error: null,
    });
  });

  it("cancel keeps the partial file, so the page offers to continue", async () => {
    start(
      (async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(DATA.subarray(0, CHUNK));
            },
          }),
        )) as unknown as typeof globalThis.fetch,
    );
    await call((s) => s.download);
    await vi.waitFor(async () => expect((await status()).receivedBytes).toBe(CHUNK));
    expect(await call((s) => s.cancel)).toMatchObject({
      state: "absent",
      receivedBytes: CHUNK,
      error: null,
    });
  });

  it("checks a model the helper could not load once: damaged files read as corrupt, sound ones as failed", async () => {
    start(served() as unknown as typeof globalThis.fetch);
    await call((s) => s.download);
    await vi.waitFor(async () => expect((await status()).state).toBe("ready"));
    const { directory } = await status();
    const marker = NodePath.join(directory, SPEECH_MODEL_LOAD_FAILED_MARKER);

    await NodeFSP.writeFile(marker, "");
    expect((await status()).error?.code).toBe("failed");
    await expect(NodeFSP.stat(marker)).rejects.toThrow();

    await call((s) => s.remove);
    await call((s) => s.download);
    await vi.waitFor(async () => expect((await status()).state).toBe("ready"));
    await NodeFSP.writeFile(NodePath.join(directory, "encoder.onnx"), Buffer.alloc(DATA.length, 8));
    await NodeFSP.writeFile(marker, "");
    expect(await status()).toMatchObject({ state: "failed", error: { code: "corrupt" } });
    // The marker is gone and the error stays for the next poll.
    await expect(NodeFSP.stat(marker)).rejects.toThrow();
    expect(await status()).toMatchObject({ state: "failed", error: { code: "corrupt" } });
  });

  it("clears a load-failed marker with no model behind it and reports nothing", async () => {
    start(served() as unknown as typeof globalThis.fetch);
    const { directory } = await status();
    await NodeFSP.mkdir(directory, { recursive: true });
    const marker = NodePath.join(directory, SPEECH_MODEL_LOAD_FAILED_MARKER);
    await NodeFSP.writeFile(marker, "");
    expect(await status()).toMatchObject({ state: "absent", error: null });
    await expect(NodeFSP.stat(marker)).rejects.toThrow();
  });

  /** A host that sends one chunk and then holds the body open; records each request's signal. */
  const hanging = (signals: Array<AbortSignal>) =>
    (async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(DATA.subarray(0, CHUNK));
          },
        }),
      );
    }) as unknown as typeof globalThis.fetch;

  it("remove stops a running download before it deletes the folder", async () => {
    const signals: Array<AbortSignal> = [];
    start(hanging(signals));
    await call((s) => s.download);
    await vi.waitFor(async () => expect((await status()).receivedBytes).toBe(CHUNK));
    const { directory } = await status();
    expect(await call((s) => s.remove)).toMatchObject({
      state: "absent",
      receivedBytes: 0,
      error: null,
    });
    expect(signals[0]?.aborted).toBe(true);
    await expect(NodeFSP.stat(directory)).rejects.toThrow();
  });

  it("closing the service stops a running download and keeps the partial file", async () => {
    const signals: Array<AbortSignal> = [];
    start(hanging(signals));
    await call((s) => s.download);
    await vi.waitFor(async () => expect((await status()).receivedBytes).toBe(CHUNK));
    const { directory } = await status();
    await runtime.dispose();
    expect(signals[0]?.aborted).toBe(true);
    expect((await NodeFSP.stat(NodePath.join(directory, "encoder.onnx.partial"))).size).toBe(CHUNK);
  });
});
