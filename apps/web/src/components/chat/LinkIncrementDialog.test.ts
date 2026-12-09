import { describe, expect, it } from "vite-plus/test";

import { incrementListInput } from "./LinkIncrementDialog";

describe("LinkIncrementDialog list input", () => {
  it("asks the server for one page per opened page, never past its cap", () => {
    expect(incrementListInput("  ", null, 1)).toEqual({ limit: 50 });
    expect(incrementListInput(" billing ", "active", 3)).toEqual({
      query: "billing",
      status: "active",
      limit: 150,
    });
    expect(incrementListInput("", null, 40)).toEqual({ limit: 300 });
  });

});
