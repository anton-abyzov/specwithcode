import { ServerProviderUsageLimits } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";

import { resolveUsageLimitsAfterProbe } from "./providerUsageLimits.ts";
import { readDeepSeekBalance } from "./deepSeekBalance.ts";
import { OPEN_MODEL_MISSING_KEY } from "./ProviderInstanceEnvironment.ts";

const launch = {
  ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic",
  ANTHROPIC_AUTH_TOKEN: "instance-key",
};
const usd = {
  currency: "USD",
  total_balance: "10.1200",
  granted_balance: "0.00",
  topped_up_balance: "10.1200",
};
const cny = { currency: "CNY", total_balance: "0", granted_balance: "0", topped_up_balance: "0" };

describe("DeepSeek account balance", () => {
  it("reads the origin-level endpoint and preserves currency, precision, and zero through the contract", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ is_available: false, balance_infos: [usd, cny] }));
    const limits = await Effect.runPromise(readDeepSeekBalance(launch, false, request));
    expect(Schema.decodeUnknownSync(ServerProviderUsageLimits)(limits).deepSeekBalance).toEqual({
      isAvailable: false,
      balances: [
        { currency: "USD", total: "10.1200", granted: "0.00", toppedUp: "10.1200" },
        { currency: "CNY", total: "0", granted: "0", toppedUp: "0" },
      ],
    });
    expect(String(request.mock.calls[0]?.[0])).toBe("https://api.deepseek.com/user/balance");
    expect(request.mock.calls[0]?.[1]).toMatchObject({
      method: "GET",
      redirect: "error",
      headers: { Authorization: "Bearer instance-key" },
      signal: expect.any(AbortSignal),
    });
  });

  it.each([
    "https://proxy.example",
    "https://api.deepseek.com.evil.example",
    "http://api.deepseek.com",
    "https://api.deepseek.com:444",
    "https://u@api.deepseek.com",
    "bad url",
  ])("skips route %s", async (url) => {
    const request = vi.fn<typeof fetch>();
    const limits = await Effect.runPromise(
      readDeepSeekBalance({ ...launch, ANTHROPIC_BASE_URL: url }, false, request),
    );
    expect(limits.unavailable?.reason).toBe("unsupported");
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["", false],
    [OPEN_MODEL_MISSING_KEY, false],
    ["instance-key", true],
  ] as const)("skips missing or shadowed credentials", async (token, overridden) => {
    const request = vi.fn<typeof fetch>();
    const result = await Effect.runPromise(
      readDeepSeekBalance({ ...launch, ANTHROPIC_AUTH_TOKEN: token }, overridden, request),
    );
    expect(result.unavailable).toBeDefined();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([401, 403, 429, 500])("returns only the status for HTTP %i", async (status) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("private body", { status }));
    const result = await Effect.runPromise(readDeepSeekBalance(launch, false, request));
    expect(result.unavailable?.message).toBe(`DeepSeek balance request failed (HTTP ${status}).`);
    expect(result.deepSeekBalance).toBeUndefined();
  });

  it.each([
    { is_available: true, balance_infos: [{ ...usd, granted_balance: undefined }] },
    { is_available: true, balance_infos: [{ ...usd, total_balance: "private body" }] },
    { balance_infos: [] },
  ])("rejects incomplete or malformed balances", async (payload) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload));
    const result = await Effect.runPromise(readDeepSeekBalance(launch, false, request));
    expect(result.unavailable?.message).toBe("DeepSeek returned an unreadable balance.");
    expect(result.deepSeekBalance).toBeUndefined();
  });

  it("replaces previously observed money with an explicit refresh failure", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ is_available: true, balance_infos: [usd] }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const poll = readDeepSeekBalance(launch, false, request);
    const published = await Effect.runPromise(poll);
    const probed = await Effect.runPromise(poll);
    expect(published.deepSeekBalance).toBeDefined();
    expect(probed.unavailable?.reason).toBe("probeFailed");
    expect(resolveUsageLimitsAfterProbe({ openModelPreset: "deepseek", published, probed })).toBe(
      probed,
    );
  });

  it("redacts network and JSON failures", async () => {
    for (const request of [
      vi.fn<typeof fetch>().mockRejectedValue(new Error("private transport detail")),
      vi.fn<typeof fetch>().mockResolvedValue(new Response("private body")),
    ]) {
      const result = await Effect.runPromise(readDeepSeekBalance(launch, false, request));
      expect(result.unavailable?.message).toBe("DeepSeek balance could not be read.");
    }
  });
});
