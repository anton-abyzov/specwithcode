import { describe, expect, it } from "vite-plus/test";

import { githubMediaFetchUrl, githubMediaFileName } from "./githubMedia.ts";

describe("githubMediaFetchUrl", () => {
  it("keeps user attachments on github.com without query or fragment", () => {
    expect(
      githubMediaFetchUrl("https://github.com/user-attachments/assets/1a2b-3c4d?x=1#top"),
    ).toBe("https://github.com/user-attachments/assets/1a2b-3c4d");
    expect(githubMediaFetchUrl("https://www.github.com/user-attachments/assets/abc")).toBe(
      "https://github.com/user-attachments/assets/abc",
    );
  });

  it("keeps legacy /assets/<n>/ attachment paths", () => {
    expect(githubMediaFetchUrl("https://github.com/owner/repo/assets/12345/ab-cd")).toBe(
      "https://github.com/owner/repo/assets/12345/ab-cd",
    );
    expect(githubMediaFetchUrl("https://github.com/owner/repo/assets/abc/ab-cd")).toBeNull();
  });

  it("rewrites blob and raw file links to the raw host", () => {
    expect(githubMediaFetchUrl("https://github.com/owner/repo/blob/main/docs/shot.png")).toBe(
      "https://raw.githubusercontent.com/owner/repo/main/docs/shot.png",
    );
    expect(
      githubMediaFetchUrl("https://github.com/owner/repo/raw/feature/x/shot.png?raw=true"),
    ).toBe("https://raw.githubusercontent.com/owner/repo/feature/x/shot.png");
    expect(githubMediaFetchUrl("https://github.com/owner/repo/blob/main/docs/")).toBeNull();
  });

  it("canonicalizes raw and LFS hosts, dropping port, userinfo and fragment", () => {
    expect(
      githubMediaFetchUrl("https://user:pw@RAW.githubusercontent.com:443/o/r/main/a.png?t=1#f"),
    ).toBe("https://raw.githubusercontent.com/o/r/main/a.png?t=1");
    expect(githubMediaFetchUrl("https://media.githubusercontent.com/media/o/r/main/a.png")).toBe(
      "https://media.githubusercontent.com/media/o/r/main/a.png",
    );
  });

  it.each([
    "http://github.com/user-attachments/assets/abc",
    "http://raw.githubusercontent.com/o/r/main/a.png",
    "https://objects.githubusercontent.com/abc",
    "https://private-user-images.githubusercontent.com/1/a.png?jwt=x",
    "https://example.com/user-attachments/assets/abc",
    "https://github.com/owner/repo/pull/1",
    "https://github.com/owner",
    "not a url",
    "",
  ])("leaves %j to load directly", (source) => {
    expect(githubMediaFetchUrl(source)).toBeNull();
  });
});

describe("githubMediaFileName", () => {
  it("decodes the last path segment", () => {
    expect(githubMediaFileName("https://raw.githubusercontent.com/o/r/main/My%20Shot.png")).toBe(
      "My Shot.png",
    );
  });

  it("keeps a segment that does not decode", () => {
    expect(githubMediaFileName("https://raw.githubusercontent.com/o/r/main/bad%E0%A4.png")).toBe(
      "bad%E0%A4.png",
    );
  });

  it("strips control characters and slashes that decoding reveals", () => {
    expect(
      githubMediaFileName("https://raw.githubusercontent.com/o/r/main/a%0Ab%2Fc%5Cd%00.png"),
    ).toBe("abcd.png");
  });

  it("falls back to a fixed name when nothing is left", () => {
    expect(githubMediaFileName("https://github.com/")).toBe("github-media");
    expect(githubMediaFileName("https://raw.githubusercontent.com/o/r/main/%0A%2F")).toBe(
      "github-media",
    );
  });
});
