import { cliReleaseDownloadBaseUrl } from "@specweave-studio/shared/cliRelease";
import { isHeldRelease, isPrereleaseBuild } from "@specweave-studio/shared/releasePromotion";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

/**
 * Asks GitHub whether one release is still a pre-release, so a machine with
 * "Include pre-releases" off can refuse a remote update to it (AC-14). The
 * answer is advisory: `unknown` (offline, rate limited, a mirror that is not
 * GitHub, no such tag) lets the update go ahead as it did before the setting.
 */
export type ReleasePromotionAnswer = "prerelease" | "promoted" | "unknown";

// Short, because the person who asked for the update is waiting on it.
const LOOKUP_TIMEOUT = Duration.seconds(5);

const TaggedRelease = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.optional(Schema.Boolean),
  prerelease: Schema.optional(Schema.Boolean),
  body: Schema.optional(Schema.NullOr(Schema.String)),
});
const decodeTaggedRelease = Schema.decodeUnknownEffect(Schema.fromJsonString(TaggedRelease));

/**
 * GitHub's API URL for the release a download base URL points at, or
 * undefined when the base URL is not a github.com release (a mirror cannot be
 * asked).
 */
export function releaseTagApiUrl(version: string, releaseBaseUrl?: string): string | undefined {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/releases\/download\/v[^/]+$/.exec(
    cliReleaseDownloadBaseUrl(version, releaseBaseUrl),
  );
  if (match === null) return undefined;
  const [, owner, repo] = match;
  return `https://api.github.com/repos/${owner}/${repo}/releases/tags/v${encodeURIComponent(version)}`;
}

export const lookUpReleasePromotion = Effect.fn("cloud.release_promotion_lookup")(
  function* (input: { readonly version: string; readonly releaseBaseUrl?: string | undefined }) {
    const url = releaseTagApiUrl(input.version, input.releaseBaseUrl);
    if (url === undefined) {
      yield* Effect.logInfo("Release promotion not checked: the release origin is not GitHub.", {
        version: input.version,
      });
      return "unknown" as ReleasePromotionAnswer;
    }
    const httpClient = yield* HttpClient.HttpClient;
    return yield* httpClient
      .execute(
        HttpClientRequest.get(url).pipe(
          HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
        ),
      )
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
        Effect.flatMap(decodeTaggedRelease),
        Effect.map((release): ReleasePromotionAnswer => {
          if (release.tag_name !== `v${input.version}`) return "unknown";
          const subject = {
            version: input.version,
            draft: release.draft,
            prerelease: release.prerelease,
            body: release.body,
          };
          return isPrereleaseBuild(subject) || isHeldRelease(release.body)
            ? "prerelease"
            : "promoted";
        }),
        Effect.timeoutOrElse({
          duration: LOOKUP_TIMEOUT,
          orElse: () => Effect.fail("timed out" as const),
        }),
        Effect.catch((error) =>
          Effect.logWarning("Could not ask GitHub whether a release is still a pre-release.", {
            version: input.version,
            error: typeof error === "string" ? error : String(error),
          }).pipe(Effect.as("unknown" as ReleasePromotionAnswer)),
        ),
      );
  },
);
