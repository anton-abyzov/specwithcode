/**
 * The loopback address Slack redirects the browser to after the person allows
 * their Slack app (`http://localhost:<port>/api/slack/oauth/callback`).
 *
 * It needs no Persi session: completing a sign-in requires the single-use
 * state Persi generated for an authenticated `slack.startSignIn`, and the code
 * is bound to that sign-in's PKCE verifier. The path is kept out of request
 * traces (`http.ts`) because its query holds the authorization code.
 *
 * @module slackOAuthRoute
 */
import { SLACK_OAUTH_CALLBACK_PATH } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { HttpRouter } from "effect/http";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as SlackAccountService from "./SlackAccountService.ts";

export const layer = HttpRouter.add(
  "GET",
  SLACK_OAUTH_CALLBACK_PATH,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const service = yield* SlackAccountService.SlackAccountService;
    const queryIndex = request.url.indexOf("?");
    const page = yield* service.callbackPage(
      queryIndex === -1 ? "" : request.url.slice(queryIndex),
    );
    return HttpServerResponse.text(page, {
      contentType: "text/html; charset=utf-8",
      headers: {
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
      },
    });
  }),
);
