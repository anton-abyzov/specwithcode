import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { RpcClientError } from "effect/rpc";
import * as Socket from "effect/socket/Socket";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import {
  formatEnvironmentQueryError,
  UNEXPLAINED_FAILURE,
  UNREADABLE_ANSWER,
  useEnvironmentQuery,
} from "./query";

const socketReadError = new RpcClientError.RpcClientError({
  reason: new Socket.SocketReadError({ cause: new Error("ping timeout") }),
});

describe("formatEnvironmentQueryError", () => {
  it("shows nothing when the socket under the request was lost", () => {
    expect(formatEnvironmentQueryError(Cause.fail(socketReadError))).toBeNull();
    expect(
      formatEnvironmentQueryError(
        Cause.fail(
          new RpcClientError.RpcClientError({
            reason: new Socket.SocketCloseError({ code: 1006 }),
          }),
        ),
      ),
    ).toBeNull();
  });

  it("keeps the reason for a machine that is not connected or offline", () => {
    expect(
      formatEnvironmentQueryError(Cause.fail(new Error("Anton's MacBook is not connected."))),
    ).toBe("Anton's MacBook is not connected.");
    expect(
      formatEnvironmentQueryError(Cause.fail(new Error("Environment remote-1 is offline."))),
    ).toBe("Environment remote-1 is offline.");
    expect(
      formatEnvironmentQueryError(Cause.fail(new Error("Build box stopped responding."))),
    ).toBe("Build box stopped responding.");
  });

  it("says in plain words when an answer could not be decoded", () => {
    // m1, December 4, 2026: provider.auth.subscribe failed on an undefined refusal.
    const decode = new Error('Expected JSON value\n  at [0]["refusal"]');
    expect(formatEnvironmentQueryError(Cause.die(decode))).toBe(UNREADABLE_ANSWER);
    expect(formatEnvironmentQueryError(Cause.fail(decode))).toBe(UNREADABLE_ANSWER);
    expect(formatEnvironmentQueryError(Cause.fail(new Error("Expected a GitHub login.")))).toBe(
      "Expected a GitHub login.",
    );
  });

  it("keeps genuine failures visible", () => {
    expect(formatEnvironmentQueryError(Cause.fail(new Error("Repository not found.")))).toBe(
      "Repository not found.",
    );
    expect(formatEnvironmentQueryError(Cause.fail(new Error("  ")))).toBe(UNEXPLAINED_FAILURE);
    expect(formatEnvironmentQueryError(Cause.fail({ _tag: "X", detail: "Agent missing." }))).toBe(
      "Agent missing.",
    );
    expect(
      formatEnvironmentQueryError(
        Cause.fail(
          new RpcClientError.RpcClientError({
            reason: new RpcClientError.RpcClientDefect({
              message: "Unexpected frame",
              cause: new Error("Unexpected frame"),
            }),
          }),
        ),
      ),
    ).toBe("RpcClientDefect: Unexpected frame");
  });
});

describe("useEnvironmentQuery", () => {
  it("keeps the failure for callers while hiding a transport error message", () => {
    const atom = Atom.make(AsyncResult.failure<string, unknown>(Cause.fail(socketReadError)));
    let view: ReturnType<typeof useEnvironmentQuery<string, unknown>> | null = null;
    function Probe() {
      view = useEnvironmentQuery(atom);
      return null;
    }

    renderToStaticMarkup(createElement(Probe));

    expect(view).not.toBeNull();
    expect(view!.error).toBeNull();
    expect(view!.failure).toBe(socketReadError);
    expect(view!.isSuccess).toBe(false);
  });
});
