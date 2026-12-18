/**
 * SpeechModelService (1923): the local speech model for Persi Jarvis on this
 * machine. It downloads only when the owner clicks Download, one download per
 * server, keeps progress in memory and derives every other state from disk.
 *
 * @module SpeechModelService
 */
import {
  SPEECH_MODEL_RPC_METHODS,
  WsSpeechModelRpcGroup,
  type SpeechModelStatus,
  type SpeechModelStatusError,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

import { ServerConfig } from "../config.ts";
import { LiveAgentLocalSpeech } from "../liveAgent/LiveAgentLocalSpeech.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import {
  PARAKEET_V3_ASSETS,
  PARAKEET_V3_FOLDER,
  PARAKEET_V3_MODEL,
  SpeechModelDownloadError,
  clearLoadFailedMarker,
  downloadSpeechModel,
  hasLoadFailedMarker,
  isSpeechModelReady,
  removeSpeechModel,
  speechModelBytesOnDisk,
  speechModelErrorMessage,
  speechModelTotalBytes,
  verifySpeechModel,
  type SpeechModelAsset,
  type SpeechModelDownloadOptions,
  type SpeechModelProgress,
} from "./speechModelDownload.ts";

export class SpeechModelService extends Context.Service<
  SpeechModelService,
  {
    /** Polled by the page while a download runs; never hashes. */
    readonly status: Effect.Effect<SpeechModelStatus>;
    /** Starts the download unless one runs, and answers at once. */
    readonly download: Effect.Effect<SpeechModelStatus>;
    /** Stops the download and keeps partial files, so the next one resumes. */
    readonly cancel: Effect.Effect<SpeechModelStatus>;
    /** Re-hashes the installed files; a damaged one is removed and reported. */
    readonly verify: Effect.Effect<SpeechModelStatus>;
    /** Stops any download and deletes the model folder. */
    readonly remove: Effect.Effect<SpeechModelStatus>;
  }
>()("specweave-studio/speechModel/SpeechModelService") {}

/** What a test or another host injects; production uses the pinned list and real I/O. */
export type SpeechModelServiceOptions = Pick<
  SpeechModelDownloadOptions,
  "fetch" | "freeBytes" | "stallMs" | "now"
> & {
  readonly assets?: ReadonlyArray<SpeechModelAsset>;
  /** Whether this host can run the model; production asks for a Mac with Apple silicon. */
  readonly supportedHost?: boolean;
};

const isSupportedHost = () => process.platform === "darwin" && process.arch === "arm64";

interface Running {
  readonly abort: AbortController;
  readonly done: Deferred.Deferred<void>;
  /** Written by the download's progress callback. */
  progress: SpeechModelProgress | null;
}

/** The desktop app's helper could not load files that still verify. */
const LOAD_FAILED: SpeechModelStatusError = {
  code: "failed",
  message:
    "The speech model is on this Mac but could not be loaded. Update Persi, or remove the model and download it again.",
};

const failure = (code: SpeechModelStatusError["code"]): SpeechModelStatusError => ({
  code,
  message: speechModelErrorMessage(code),
});

/** A cancel is not an error: the partial files stay and the state reads as absent. */
const errorOf = (cause: unknown): SpeechModelStatusError | null => {
  if (cause instanceof SpeechModelDownloadError) {
    return cause.code === "cancelled" ? null : { code: cause.code, message: cause.message };
  }
  return failure("failed");
};

const make = (options: SpeechModelServiceOptions) =>
  Effect.gen(function* () {
    const layerScope = yield* Effect.scope;
    const config = yield* ServerConfig;
    const path = yield* Path.Path;
    const directory = path.join(config.baseDir, "voice", PARAKEET_V3_FOLDER);
    const assets = options.assets ?? PARAKEET_V3_ASSETS;
    const totalBytes = speechModelTotalBytes(assets);
    /**
     * Local speech is offered only when the shared switch is on and the host can run the
     * model. Otherwise download and verify are refused, so no client can make this host
     * fetch 672 MB; cancel and remove stay, so a folder left behind can be cleaned up.
     */
    const offered = (yield* LiveAgentLocalSpeech) && (options.supportedHost ?? isSupportedHost());
    const running = yield* Ref.make<Running | null>(null);
    /** Kept until the next download, verify or remove, so a polled `failed` stays. */
    const lastError = yield* Ref.make<SpeechModelStatusError | null>(null);
    /** Bytes hashed so far while `verify` runs; written by its progress callback. */
    const verifying: { bytes: number | null } = { bytes: null };
    /** Starts, verifies, removals and the load-failed check run one at a time. */
    const gate = yield* Semaphore.make(1);

    const fromDisk = Effect.promise(() =>
      Promise.all([
        isSpeechModelReady(directory, assets),
        speechModelBytesOnDisk(directory, assets),
      ]),
    );

    const verifyNow = Effect.gen(function* () {
      verifying.bytes = 0;
      return yield* Effect.tryPromise(() =>
        verifySpeechModel(directory, assets, {
          onProgress: (progress) => {
            verifying.bytes = progress.receivedBytes;
          },
          ...(options.now ? { now: options.now } : {}),
        }),
      ).pipe(
        Effect.orElseSucceed(() => "failed" as const),
        Effect.ensuring(
          Effect.sync(() => {
            verifying.bytes = null;
          }),
        ),
      );
    });

    /** The desktop app leaves `load-failed` when the helper could not load the model. */
    const checkLoadFailed = gate.withPermits(1)(
      Effect.gen(function* () {
        if ((yield* Ref.get(running)) !== null) return;
        if (!(yield* Effect.promise(() => hasLoadFailedMarker(directory)))) return;
        const result = yield* verifyNow;
        // Only files that still verify mean the helper itself could not load them. With no
        // model left there is nothing to report; a failed check reports only that.
        yield* Ref.set(
          lastError,
          result === "ready"
            ? LOAD_FAILED
            : result === "corrupt" || result === "failed"
              ? failure(result)
              : null,
        );
        yield* Effect.tryPromise(() => clearLoadFailedMarker(directory)).pipe(Effect.ignore);
      }),
    );

    /** Reads only the disk, so leftover bytes still show and can be removed. */
    const unavailableStatus = Effect.gen(function* () {
      const [, onDisk] = yield* fromDisk;
      return {
        model: PARAKEET_V3_MODEL,
        state: "failed",
        receivedBytes: onDisk,
        totalBytes,
        directory,
        error: failure("unavailable"),
      } satisfies SpeechModelStatus;
    });

    const status: SpeechModelService["Service"]["status"] = Effect.gen(function* () {
      if (!offered) return yield* unavailableStatus;
      const current = yield* Ref.get(running);
      if (current !== null) {
        const [, onDisk] = current.progress === null ? yield* fromDisk : [false, 0];
        return {
          model: PARAKEET_V3_MODEL,
          state: current.progress?.phase === "verifying" ? "verifying" : "downloading",
          receivedBytes: current.progress?.receivedBytes ?? onDisk,
          totalBytes,
          directory,
          error: null,
        } satisfies SpeechModelStatus;
      }
      const hashed = verifying.bytes;
      if (hashed !== null) {
        return {
          model: PARAKEET_V3_MODEL,
          state: "verifying",
          receivedBytes: hashed,
          totalBytes,
          directory,
          error: null,
        } satisfies SpeechModelStatus;
      }
      yield* checkLoadFailed;
      const error = yield* Ref.get(lastError);
      const [ready, onDisk] = yield* fromDisk;
      return {
        model: PARAKEET_V3_MODEL,
        state: error !== null ? "failed" : ready ? "ready" : "absent",
        receivedBytes: ready ? totalBytes : onDisk,
        totalBytes,
        directory,
        error,
      } satisfies SpeechModelStatus;
    });

    const start = gate.withPermits(1)(
      Effect.gen(function* () {
        if (!offered || (yield* Ref.get(running)) !== null) return;
        yield* Ref.set(lastError, null);
        const run: Running = {
          abort: new AbortController(),
          done: yield* Deferred.make<void>(),
          progress: null,
        };
        yield* Ref.set(running, run);
        yield* Effect.tryPromise({
          try: (interrupted) => {
            // Closing the layer's scope interrupts this fiber: stop the download too, keeping
            // the partial files for a resume.
            interrupted.addEventListener("abort", () => run.abort.abort(), { once: true });
            return downloadSpeechModel({
              directory,
              assets,
              signal: run.abort.signal,
              onProgress: (progress) => {
                run.progress = progress;
              },
              ...(options.fetch ? { fetch: options.fetch } : {}),
              ...(options.freeBytes ? { freeBytes: options.freeBytes } : {}),
              ...(options.stallMs !== undefined ? { stallMs: options.stallMs } : {}),
              ...(options.now ? { now: options.now } : {}),
            });
          },
          catch: errorOf,
        }).pipe(
          Effect.catch((error) => Ref.set(lastError, error)),
          Effect.ensuring(
            Effect.andThen(Ref.set(running, null), Deferred.succeed(run.done, undefined)),
          ),
          // The layer's scope, so the download outlives the RPC that started it.
          Effect.forkIn(layerScope),
        );
      }),
    );

    /**
     * Held under the gate, so no start can slip in between the stop and what the
     * caller does next. The running fiber never takes the gate, so awaiting it here is safe.
     */
    const stopRunning = Effect.gen(function* () {
      const current = yield* Ref.get(running);
      if (current === null) return;
      current.abort.abort();
      yield* Deferred.await(current.done);
    });

    const download: SpeechModelService["Service"]["download"] = Effect.andThen(start, status);

    const cancel: SpeechModelService["Service"]["cancel"] = Effect.andThen(
      gate.withPermits(1)(stopRunning),
      status,
    );

    const verify: SpeechModelService["Service"]["verify"] = Effect.andThen(
      gate.withPermits(1)(
        Effect.gen(function* () {
          if (!offered || (yield* Ref.get(running)) !== null) return;
          const result = yield* verifyNow;
          yield* Ref.set(
            lastError,
            result === "corrupt" || result === "failed" ? failure(result) : null,
          );
        }),
      ),
      status,
    );

    const remove: SpeechModelService["Service"]["remove"] = Effect.andThen(
      gate.withPermits(1)(
        Effect.gen(function* () {
          yield* stopRunning;
          const removed = yield* Effect.tryPromise(() => removeSpeechModel(directory)).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          yield* Ref.set(lastError, removed ? null : failure("failed"));
        }),
      ),
      status,
    );

    return SpeechModelService.of({ status, download, cancel, verify, remove });
  });

export const layer = Layer.effect(SpeechModelService, make({}));

/** The same service with injected I/O, for tests. */
export const layerWith = (options: SpeechModelServiceOptions) =>
  Layer.effect(SpeechModelService, make(options));

/**
 * The `speechModel.*` handlers, registered apart from the rest of the
 * WebSocket API (see `WsSpeechModelRpcGroup`); the group's middleware
 * authorizes every call.
 */
export const layerRpcHandlers = WsSpeechModelRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const service = yield* SpeechModelService;
    return {
      [SPEECH_MODEL_RPC_METHODS.speechModelStatus]: () => service.status,
      [SPEECH_MODEL_RPC_METHODS.speechModelDownload]: () => service.download,
      [SPEECH_MODEL_RPC_METHODS.speechModelCancel]: () => service.cancel,
      [SPEECH_MODEL_RPC_METHODS.speechModelVerify]: () => service.verify,
      [SPEECH_MODEL_RPC_METHODS.speechModelRemove]: () => service.remove,
    };
  }),
);
