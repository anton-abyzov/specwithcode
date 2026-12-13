import { describe, expect, it } from "vite-plus/test";

import {
  recordRenderErrorComponentStack,
  renderErrorComponentStackLines,
} from "./renderErrorDiagnostics";

describe("renderErrorDiagnostics", () => {
  it("adds the caught component stack to that error's report only", () => {
    const caught = new Error("Minified React error #185");
    const other = new Error("unrelated");

    recordRenderErrorComponentStack(caught, {
      componentStack: "\n    at ChatComposer\n    at ChatView\n",
    });

    expect(renderErrorComponentStackLines(caught)).toEqual([
      "",
      "Component stack:",
      "at ChatComposer\n    at ChatView",
    ]);
    expect(renderErrorComponentStackLines(other)).toEqual([]);
    expect(renderErrorComponentStackLines("string error")).toEqual([]);
  });
});
