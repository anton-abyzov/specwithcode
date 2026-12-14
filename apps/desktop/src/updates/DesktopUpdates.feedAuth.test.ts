import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as TestClock from "effect/testing/TestClock";

import * as ElectronUpdater from "../electron/ElectronUpdater.ts";
import * as DesktopUpdates from "./DesktopUpdates.ts";
import { makeHarness } from "./updatesTestHarness.ts";

/**
 * A machine whose `gh` login was revoked: `gh auth token` still prints the token, and GitHub
 * answers 401 to any check that sends it (December 14, 2026, 393 failed checks in a row).
 */
const REVOKED = "gho_revoked_token_value_000";

// electron-updater's private provider folds the HttpError into its own error.
const refusedSignIn = () => {
  const http = Object.assign(new Error("401 Unauthorized"), {
    name: "HttpError",
    statusCode: 401,
  });
  return new ElectronUpdater.ElectronUpdaterCheckForUpdatesError({
    channel: "latest",
    cause: new Error(
      `Unable to find latest version on GitHub (https://api.github.com/repos/company/app/releases/latest), please ensure a production release exists: HttpError: 401 Unauthorized\n${http.stack}`,
    ),
  });
};

const feedToken = (feed: ElectronUpdater.ElectronUpdaterFeedUrl | undefined) => {
  const token = (feed as unknown as Record<string, unknown> | undefined)?.token;
  return typeof token === "string" ? token : null;
};

const machine = (input: { platform: NodeJS.Platform; owner: string; repo: string }) => {
  const asked: string[] = [];
  const rejected: string[] = [];
  const feedSource: DesktopUpdates.UpdateFeedSourceShape = {
    resolveToken: async () => {
      asked.push("token");
      return rejected.includes(REVOKED) ? null : REVOKED;
    },
    rejectToken: (token) => {
      rejected.push(token);
    },
    // The real feed builder, minus GitHub: the github provider, private when a token is sent.
    resolveFeed: async ({ owner, repo, token }) => ({
      feed: {
        provider: "github",
        owner,
        repo,
        ...(token ? { private: true, token } : {}),
      } as ElectronUpdater.ElectronUpdaterFeedUrl,
      fallbackTag: null,
    }),
  };
  const harness = makeHarness({
    platform: input.platform,
    env: {
      STUDIO_DESKTOP_MOCK_UPDATES: "false",
      ...(input.platform === "linux" ? { APPIMAGE: "/opt/Persi.AppImage" } : {}),
    },
    feedSource,
    checkForFeed: (feed) => (feedToken(feed) === null ? Effect.void : Effect.fail(refusedSignIn())),
  });
  harness.files.set(
    "/missing/resources/app-update.yml",
    `provider: github\nowner: ${input.owner}\nrepo: ${input.repo}\n`,
  );
  return { harness, asked, rejected };
};

const failureLogs = () => {
  const logged: Array<{ readonly message: string } & Record<string, unknown>> = [];
  const logger = Logger.make(({ fiber, message }) => {
    const annotations = fiber.getRef(References.CurrentLogAnnotations);
    logged.push({ message: String(message), ...annotations });
  });
  return { logged, layer: Logger.layer([logger], { mergeWithExisting: false }) };
};

describe("DesktopUpdates with a revoked gh sign-in", () => {
  const platforms = ["win32", "linux", "darwin"] satisfies ReadonlyArray<NodeJS.Platform>;

  it.effect.each(platforms)(
    "checks the product's public repository without asking gh on %s",
    (platform) => {
      const { harness, asked } = machine({ platform, owner: "anton-abyzov", repo: "specwithcode" });
      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          yield* updates.check("manual");

          const state = yield* updates.getState;
          assert.notEqual(state.status, "error");
          assert.equal(harness.checkCount(), 1);
          assert.isNull(feedToken(harness.feedUrls().at(-1)));
          assert.deepEqual(asked, []);
        }),
      ).pipe(Effect.provide(Layer.merge(TestClock.layer(), harness.layer)));
    },
  );

  it.effect.each(platforms)(
    "retries a refused token anonymously and drops it on %s",
    (platform) => {
      const { harness, rejected } = machine({ platform, owner: "company", repo: "app" });
      const logs = failureLogs();
      return Effect.scoped(
        Effect.gen(function* () {
          const updates = yield* DesktopUpdates.DesktopUpdates;
          yield* updates.configure;
          yield* updates.check("manual");

          const state = yield* updates.getState;
          assert.notEqual(state.status, "error");
          // One refused check with the token, then one without it.
          assert.equal(harness.checkCount(), 2);
          assert.deepEqual(harness.feedUrls().map(feedToken), [REVOKED, null]);
          assert.deepEqual(rejected, [REVOKED]);
          const warning = logs.logged.find((entry) =>
            entry.message.includes("GitHub refused the update sign-in"),
          );
          assert.isDefined(warning);
          assert.equal(warning.status, 401);
          assert.notInclude(JSON.stringify(logs.logged), REVOKED);

          // The next check goes out without the refused token and needs no retry.
          yield* updates.check("manual");
          assert.equal(harness.checkCount(), 3);
          assert.isNull(feedToken(harness.feedUrls().at(-1)));
        }),
      ).pipe(Effect.provide(Layer.mergeAll(TestClock.layer(), harness.layer, logs.layer)));
    },
  );

  it.effect("logs the real reason when a check without a token fails, with no retry", () => {
    const cause = Object.assign(new Error("HttpError: 503 Service Unavailable"), {
      statusCode: 503,
    });
    const harness = makeHarness({
      platform: "win32",
      env: { STUDIO_DESKTOP_MOCK_UPDATES: "false" },
      feedSource: {
        resolveToken: async () => null,
        rejectToken: () => undefined,
        resolveFeed: async ({ owner, repo }) => ({
          feed: { provider: "github", owner, repo } as ElectronUpdater.ElectronUpdaterFeedUrl,
          fallbackTag: null,
        }),
      },
      checkForUpdates: Effect.fail(
        new ElectronUpdater.ElectronUpdaterCheckForUpdatesError({ channel: "latest", cause }),
      ),
    });
    harness.files.set(
      "/missing/resources/app-update.yml",
      "provider: github\nowner: anton-abyzov\nrepo: specwithcode\n",
    );
    const logs = failureLogs();
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        yield* updates.check("manual");

        assert.equal((yield* updates.getState).status, "error");
        assert.equal(harness.checkCount(), 1);
        const failure = logs.logged.find(
          (entry) => entry.errorTag === "ElectronUpdaterCheckForUpdatesError",
        );
        assert.isDefined(failure);
        assert.equal(failure.status, 503);
        assert.equal(failure.reason, "HttpError: 503 Service Unavailable");
      }),
    ).pipe(Effect.provide(Layer.mergeAll(TestClock.layer(), harness.layer, logs.layer)));
  });

  it.effect("logs the status and reason of an updater error event", () => {
    const harness = makeHarness();
    const logs = failureLogs();
    return Effect.scoped(
      Effect.gen(function* () {
        const updates = yield* DesktopUpdates.DesktopUpdates;
        yield* updates.configure;
        harness.emit(
          "error",
          Object.assign(new Error("403 Forbidden\nHeaders: {}"), { statusCode: 403 }),
        );
        yield* Effect.yieldNow;

        const reported = logs.logged.find(
          (entry) => entry.errorTag === "DesktopUpdaterReportedError",
        );
        assert.isDefined(reported);
        assert.equal(reported.status, 403);
        assert.equal(reported.reason, "403 Forbidden");
      }),
    ).pipe(Effect.provide(Layer.mergeAll(TestClock.layer(), harness.layer, logs.layer)));
  });
});
