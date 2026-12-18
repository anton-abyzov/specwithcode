import { expect, it } from "vite-plus/test";
import { zipSuggestion } from "./shareBundleDialogs.ts";
it("suggests a filename without taking a directory from the title", () => {
  expect(zipSuggestion("../a\\b")).toBe("-a-b.zip");
  expect(zipSuggestion("...")).toBe("bundle.zip");
  expect(zipSuggestion("Cafe\u0301")).toBe("Café.zip");
});
