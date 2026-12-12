import { it, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import type { OrchestratorMcpMachineRef } from "@specweave-studio/contracts";
import type { RemoteWorkersShape } from "../../../fleet/RemoteWorkers.ts";
import { bulkRemote, control } from "./bulkRemote.ts";
it("keeps bytes off the control channel and uses the redacted chunk path", async () => {
  const seen: string[] = [];
  const proxy: RemoteWorkersShape["proxy"] = (request) => {
    seen.push(request.tool);
    if (request.tool === "studio_file_chunk")
      expect(request.arguments.offerId).toBe("bulk:" + id + ":" + digest);
    return Effect.succeed(
      request.tool === "studio_file_chunk"
        ? { last: false, data: '{"expired":true}' }
        : { answer: '{"count":1}' },
    );
  };
  const remote = bulkRemote(
    { proxy } as RemoteWorkersShape,
    { label: "peer" } as OrchestratorMcpMachineRef,
  );
  const id = "c".repeat(64);
  const digest = "a".repeat(64);
  expect(await Effect.runPromise(remote({ action: "list", id, offset: 0 }))).toEqual({ count: 1 });
  expect(
    await Effect.runPromise(remote({ action: "write", id, digest, index: 0, data: "YQ==" })),
  ).toEqual({
    expired: true,
  });
  expect(seen).toEqual(["studio_file_bulk", "studio_file_chunk"]);
  expect(() => control(JSON.stringify({ action: "write", id, data: "YQ==" }))).toThrow();
});
