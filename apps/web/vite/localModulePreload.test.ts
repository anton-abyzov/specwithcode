import { describe, expect, it } from "vite-plus/test";

import { firstScreenFiles, localPreloadScript, type PreloadChunk } from "./localModulePreload";

const chunk = (
  fileName: string,
  options: Partial<Omit<PreloadChunk, "fileName">> = {},
): PreloadChunk => ({
  fileName,
  imports: [],
  dynamicImports: [],
  isEntry: false,
  moduleIds: [],
  ...options,
});

describe("firstScreenFiles", () => {
  const chunks = [
    chunk("assets/bootstrap.js", { isEntry: true, dynamicImports: ["assets/main.js"] }),
    chunk("assets/main.js", {
      imports: ["assets/react.js", "assets/shared.js"],
      dynamicImports: ["assets/settings.js", "assets/chat.js"],
    }),
    chunk("assets/react.js"),
    chunk("assets/shared.js", { imports: ["assets/react.js"] }),
    chunk("assets/chat.js", {
      imports: ["assets/shared.js", "assets/markdown.js"],
      dynamicImports: ["assets/viewer.js"],
      moduleIds: ["/repo/apps/web/src/components/ChatView.tsx"],
    }),
    chunk("assets/markdown.js"),
    chunk("assets/route.js", {
      moduleIds: ["/repo/apps/web/src/routes/_chat.tsx?tsr-split=component"],
    }),
    chunk("assets/settings.js", { imports: ["assets/forms.js"] }),
    chunk("assets/forms.js"),
    chunk("assets/viewer.js"),
  ];

  it("lists what the entry's main import and the first screen reach statically, once each", () => {
    expect(firstScreenFiles(chunks, "assets/bootstrap.js")).toEqual([
      "assets/main.js",
      "assets/react.js",
      "assets/shared.js",
      "assets/chat.js",
      "assets/markdown.js",
      "assets/route.js",
    ]);
  });

  it("leaves lazy features out", () => {
    const files = firstScreenFiles(chunks, "assets/bootstrap.js");
    expect(files).not.toContain("assets/settings.js");
    expect(files).not.toContain("assets/forms.js");
    expect(files).not.toContain("assets/viewer.js");
  });

  it("lists nothing for an entry it does not know", () => {
    expect(firstScreenFiles(chunks, "assets/other.js")).toEqual([]);
  });
});

describe("localPreloadScript", () => {
  const run = (hostname: string) => {
    const links: Array<{ rel: string; href: string }> = [];
    const document = {
      createElement: () => ({ rel: "", href: "" }),
      head: { appendChild: (link: { rel: string; href: string }) => links.push(link) },
    };
    new Function("location", "document", localPreloadScript(["/assets/a.js", "/assets/b.js"]))(
      { hostname },
      document,
    );
    return links;
  };

  it("asks for every file on this machine", () => {
    for (const hostname of ["127.0.0.1", "localhost", "[::1]"]) {
      expect(run(hostname)).toEqual([
        { rel: "modulepreload", href: "/assets/a.js" },
        { rel: "modulepreload", href: "/assets/b.js" },
      ]);
    }
  });

  it("asks for nothing on any other origin", () => {
    expect(run("machine.example.com")).toEqual([]);
    expect(run("127.0.0.1.example.com")).toEqual([]);
  });
});
