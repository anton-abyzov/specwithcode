import * as NodeOS from "node:os";

import { describe, expect, it } from "vite-plus/test";

import { diskSpaceFrom, readDiskSpace } from "./DiskSpace.ts";

describe("disk space (1922)", () => {
  it("turns blocks into bytes, using what an unprivileged process can write", () => {
    expect(diskSpaceFrom({ bsize: 4096n, blocks: 1000n, bavail: 250n })).toEqual({
      totalBytes: 4_096_000,
      availableBytes: 1_024_000,
    });
  });

  it("refuses readings that make no sense", () => {
    expect(diskSpaceFrom({ bsize: 4096n, blocks: 0n, bavail: 0n })).toBeUndefined();
    expect(diskSpaceFrom({ bsize: 4096n, blocks: 10n, bavail: 11n })).toBeUndefined();
  });

  it("reads a real folder with one call and gives nothing for a missing one", async () => {
    const disk = await readDiskSpace(NodeOS.tmpdir());
    expect(disk!.totalBytes).toBeGreaterThan(0);
    expect(disk!.availableBytes).toBeLessThanOrEqual(disk!.totalBytes);
    expect(await readDiskSpace("/no/such/folder/for/persi")).toBeUndefined();
  });
});
