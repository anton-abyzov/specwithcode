import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { lookUpReleasePromotion, releaseTagApiUrl } from "./releasePromotionLookup.ts";

const answering = (body: unknown, asked: string[] = []) =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      asked.push(request.url);
      return HttpClientResponse.fromWeb(request, Response.json(body));
    }),
  );

it("asks the repository the release origin names, and never a mirror", () => {
  expect(releaseTagApiUrl("1.2.6")).toBe(
    "https://api.github.com/repos/anton-abyzov/persi/releases/tags/v1.2.6",
  );
  expect(releaseTagApiUrl("1.2.6", "https://github.com/acme/persi-fork/releases/download/")).toBe(
    "https://api.github.com/repos/acme/persi-fork/releases/tags/v1.2.6",
  );
  expect(releaseTagApiUrl("1.2.6", "https://mirror.example.test/persi")).toBeUndefined();
});

it.effect("tells a pre-release, a held build and a promoted release apart", () =>
  Effect.gen(function* () {
    const ask = (body: unknown) =>
      lookUpReleasePromotion({ version: "1.2.6" }).pipe(
        Effect.provideService(HttpClient.HttpClient, answering(body)),
      );
    expect(yield* ask({ tag_name: "v1.2.6", prerelease: true, body: null })).toBe("prerelease");
    expect(
      yield* ask({
        tag_name: "v1.2.6",
        prerelease: false,
        body: "<!-- release-train: hold: smoke failed -->",
      }),
    ).toBe("prerelease");
    expect(yield* ask({ tag_name: "v1.2.6", prerelease: false, body: "Notes" })).toBe("promoted");
    // An answer for another tag, or one of another shape, decides nothing.
    expect(yield* ask({ tag_name: "v1.2.5", prerelease: true })).toBe("unknown");
    expect(yield* ask({ message: "API rate limit exceeded" })).toBe("unknown");
  }),
);

it.effect("does not ask when the release origin is a mirror", () =>
  Effect.gen(function* () {
    const asked: string[] = [];
    const answer = yield* lookUpReleasePromotion({
      version: "1.2.6",
      releaseBaseUrl: "https://mirror.example.test/persi",
    }).pipe(
      Effect.provideService(
        HttpClient.HttpClient,
        answering({ tag_name: "v1.2.6", prerelease: true }, asked),
      ),
    );
    expect(answer).toBe("unknown");
    expect(asked).toEqual([]);
  }),
);
