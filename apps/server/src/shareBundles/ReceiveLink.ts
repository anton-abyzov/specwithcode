// @effect-diagnostics nodeBuiltinImport:off -- private temporary archive for the checked desktop importer.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeTimersPromises from "node:timers/promises";
import {
  SHARE_BUNDLE_LIMITS,
  ShareBundleError,
  type ShareReceiveLinkInput,
  type ShareReceiveLinkResult,
} from "@specweave-studio/contracts";
import { parseShareLink } from "@specweave-studio/shared/shareLink";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { publicHttpsGet, TransportFailure } from "../network/publicHttpsGet.ts";
import type { BundleService } from "./BundleService.ts";

const maxArchive = SHARE_BUNDLE_LIMITS.maxBytes + 64 * 1024 ** 2;
const rangeBytes = 16 * 1024 ** 2;
const refusal = (
  message = "Persi could not receive this share.",
  code: ShareBundleError["code"] = "failed",
) => new ShareBundleError({ message, code });
const changed = () => refusal("The share changed, start again.", "changed");
const isShareError = Schema.is(ShareBundleError);
class Busy {
  readonly seconds: number;
  constructor(seconds: number) {
    this.seconds = seconds;
  }
}
const wait = (seconds: number, signal: AbortSignal) =>
  NodeTimersPromises.setTimeout(seconds * 1000, undefined, { signal });
type Options = {
  client?: typeof publicHttpsGet;
  pause?: (seconds: number, signal: AbortSignal) => Promise<void>;
  temp?: string;
  statfs?: (path: string) => Promise<{ bavail: number; bsize: number }>;
};
async function retry<T>(
  work: (attempt: number) => Promise<T>,
  signal: AbortSignal,
  pause: NonNullable<Options["pause"]>,
  range: boolean,
) {
  for (let tries = 0; ; tries++) {
    signal.throwIfAborted();
    try {
      return await work(tries);
    } catch (error) {
      if (tries >= 2) {
        if (error instanceof Busy) throw refusal("This share is busy. Try again later.");
        throw error;
      }
      if (error instanceof Busy) await pause(error.seconds, signal);
      else if (!range || !(error instanceof TransportFailure)) throw error;
      else await pause(tries + 1, signal);
    }
  }
}
function retrySeconds(clock: Clock.Clock, value?: string) {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value);
  // Date.parse also accepts decimals, signed numbers and normalized invalid dates.
  // Require a canonical IMF-fixdate including the correct weekday.
  if (!/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value))
    return undefined;
  const millis = Date.parse(value);
  if (
    !Number.isFinite(millis) ||
    DateTime.toDateUtc(DateTime.makeUnsafe(millis)).toUTCString() !== value
  )
    return undefined;
  return Math.ceil((millis - clock.currentTimeMillisUnsafe()) / 1000);
}
function busy(seconds: number): never {
  if (!Number.isFinite(seconds) || seconds > 60)
    throw refusal("This share is busy. Try again later.");
  throw new Busy(Math.max(1, seconds));
}
async function download(
  link: string,
  passcode: string | undefined,
  path: string,
  signal: AbortSignal,
  clock: Clock.Clock,
  { client = publicHttpsGet, pause = wait, statfs = NodeFSP.statfs }: Options,
) {
  const wrapper = new URL(link);
  const zip = new URL("zip", wrapper);
  let cookie: string | undefined;
  if (passcode !== undefined) {
    if (!passcode || passcode.length > 512) throw refusal("Check the passcode.", "invalid");
    const form = new URLSearchParams({ passcode }).toString();
    await retry(
      () =>
        client(wrapper, { form }, signal, (status, headers) => {
          // Only the explicit pre-hash refusal is safe to replay. A generic
          // gateway failure may have happened after a miss was recorded.
          if (status === 503 && headers["retry-after"] === "1") busy(1);
          if (status === 429) {
            if (headers["retry-after"] !== undefined)
              busy(retrySeconds(clock, headers["retry-after"]) ?? 15);
            throw refusal("Too many attempts. Try again later.");
          }
          if (status === 403) throw refusal("Check the passcode.", "invalid");
          const cookies = headers["set-cookie"]?.filter((value) => /^persi-share\s*=/.test(value));
          if (status !== 303 || headers.location !== link || cookies?.length !== 1) throw refusal();
          const [pair, ...attributes] = cookies[0]!.split(/;\s*/);
          if (
            !pair ||
            !/^persi-share=[1-9][0-9]{0,14}\.[a-f0-9]{64}$/.test(pair) ||
            !attributes.includes("Secure") ||
            !attributes.includes("HttpOnly") ||
            !attributes.includes("Path=" + wrapper.pathname) ||
            attributes.some((a) => /^domain\s*=/i.test(a)) ||
            attributes.filter((a) => /^path\s*=/i.test(a)).length !== 1
          )
            throw refusal();
          cookie = pair;
          return 0;
        }),
      signal,
      pause,
      false,
    );
  }
  const file = await NodeFSP.open(path, "wx", 0o600);
  try {
    let offset = 0,
      total: number | undefined,
      etag: string | undefined;
    for (;;) {
      const last = Math.min(offset + rangeBytes, total ?? maxArchive) - 1;
      const bytes = await retry(
        (attempt) =>
          client(
            zip,
            {
              range: "bytes=" + offset + "-" + last,
              ...(etag ? { etag } : {}),
              ...(cookie ? { cookie } : {}),
            },
            signal,
            (status, headers) => {
              if (status === 429) busy(retrySeconds(clock, headers["retry-after"]) ?? 15);
              if (status === 502 || status === 503 || status === 504) {
                const seconds = retrySeconds(clock, headers["retry-after"]);
                if (seconds !== undefined) busy(seconds);
                throw new TransportFailure();
              }
              if (status === 403)
                throw refusal("A copy link and its passcode may be required.", "invalid");
              if (
                etag !== undefined &&
                (status === 200 || (status === 206 && headers.etag !== etag))
              )
                throw changed();
              if (status !== 206 || !headers.etag || !/^"[a-f0-9]{64}"$/.test(headers.etag))
                throw refusal();
              const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers["content-range"] ?? "");
              if (!match) throw refusal();
              const length = Number(match[3]);
              if (length > maxArchive)
                throw refusal("The archive exceeds 4 GiB plus 64 MiB of framing.", "too_large");
              if (total !== undefined && total !== length) throw changed();
              const end = Math.min(last + 1, length);
              if (Number(match[1]) !== offset || Number(match[2]) !== end - 1 || end <= offset)
                throw refusal();
              total = length;
              etag = headers.etag;
              return end - offset;
            },
            attempt,
          ),
        signal,
        pause,
        true,
      );
      signal.throwIfAborted();
      if (!offset && total !== undefined) {
        const space = await statfs(path);
        if (space.bavail * space.bsize < total)
          throw refusal("Not enough space to receive this share.", "quota");
      }
      await file.writeFile(bytes, { signal });
      offset += bytes.length;
      if (offset === total) break;
      if (!bytes.length || offset >= maxArchive) throw refusal();
    }
  } finally {
    await file.close();
  }
}

export function receiveLink(
  input: ShareReceiveLinkInput,
  publish: BundleService["Service"]["importZip"],
  options: Options = {},
): Effect.Effect<ShareReceiveLinkResult, ShareBundleError> {
  return Effect.gen(function* () {
    const parsed = input.link.length <= 512 ? parseShareLink(input.link) : null;
    if (!parsed) return yield* refusal("Enter a valid HTTPS share link.", "invalid");
    const host = new URL(parsed.origin).hostname;
    if (input.step === "look") return { host };
    if (input.confirmedHost !== host)
      return yield* refusal("Confirm the share host first.", "invalid");
    const dir = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          NodeFSP.mkdtemp(NodePath.join(options.temp ?? NodeOS.tmpdir(), "persi-receive-")),
        catch: () => refusal(),
      }),
      (folder) =>
        Effect.tryPromise(() =>
          NodeFSP.rm(folder, { recursive: true, force: true, maxRetries: 3 }),
        ).pipe(Effect.catch(() => Effect.logWarning("shareBundles.receive.cleanup.failed"))),
    );
    const clock = yield* Clock.Clock;
    const path = NodePath.join(dir, "bundle.zip");
    // Await the writer's close even on interruption, before removing the directory.
    yield* Effect.callback<void, ShareBundleError>((resume, signal) => {
      const finished = download(input.link, input.passcode, path, signal, clock, options).then(
        () => resume(Effect.void),
        (error: unknown) => resume(Effect.fail(isShareError(error) ? error : refusal())),
      );
      return Effect.promise(() => finished);
    });
    return yield* publish({ path });
  }).pipe(Effect.scoped);
}
