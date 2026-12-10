import { describe, expect, it } from "vite-plus/test";

import { displayFolder } from "./displayFolder";

describe("displayFolder", () => {
  it.each([
    ["/Users/anton", "~"],
    ["/Users/anton/Projects/app", "~/Projects/app"],
    ["/home/jay", "~"],
    ["C:\\Users\\Jay", "~"],
    ["c:\\Users\\Jay\\src\\app", "~\\src\\app"],
  ])("shortens the home folder in %s", (path, shown) => {
    expect(displayFolder(path)).toBe(shown);
  });

  it.each([
    "/Users",
    "/var/Users/x",
    "/Volumes/Data/Users/x",
    "D:\\Projects\\app",
    "C:\\Program Files\\Users\\x",
    "~/already/short",
    "",
  ])("leaves %j unchanged", (path) => {
    expect(displayFolder(path)).toBe(path);
  });
});
