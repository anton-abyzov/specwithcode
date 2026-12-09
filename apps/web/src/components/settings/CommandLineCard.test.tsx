import type {
  DesktopCommandLineToolReason,
  DesktopCommandLineToolState,
} from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { CommandLineToolView } from "./CommandLineCard";

const base: DesktopCommandLineToolState = {
  platform: "darwin",
  unavailable: null,
  commandPath: "/Users/ada/.local/bin/specwithcode",
  binDirectory: "/Users/ada/.local/bin",
  install: "none",
  pointsAt: null,
  version: null,
  appVersion: "1.0.310",
  onPath: "yes",
  shadowedBy: null,
  startupFile: "/Users/ada/.zprofile",
  pathLine: 'export PATH="$HOME/.local/bin:$PATH" # Added by SpecWithCode',
  startupLineAdded: false,
};

const render = (
  state: Partial<DesktopCommandLineToolState> | null,
  extra: { error?: DesktopCommandLineToolReason | string; variant?: "card" | "offer" } = {},
) =>
  renderToStaticMarkup(
    <CommandLineToolView
      variant={extra.variant ?? "offer"}
      state={state === null ? null : { ...base, ...state }}
      pending={false}
      error={extra.error ?? null}
      onAction={() => {}}
      onOpenDocs={() => {}}
    />,
  );

describe("CommandLineToolView", () => {

  it("offers the startup-file edit and the exact line when the folder is not on PATH", () => {
    const html = render({ install: "installed", version: "1.0.310", onPath: "no" });
    expect(html).toContain("/Users/ada/.local/bin is not on your terminal&#x27;s PATH yet");
    expect(html).toContain("Add it to /Users/ada/.zprofile");
    expect(html).toContain(
      "export PATH=&quot;$HOME/.local/bin:$PATH&quot; # Added by SpecWithCode",
    );
  });

  it("only shows the line for a shell the app does not know", () => {
    const html = render({ install: "installed", onPath: "no", startupFile: null });
    expect(html).not.toContain("Add it to");
    expect(html).toContain("# Added by SpecWithCode");
  });

  it("never offers to replace a managed wrapper or another file", () => {
    for (const install of ["blocked-managed", "blocked-other"] as const) {
      const html = render({ install });
      expect(html).not.toContain("Install command-line tool");
      expect(html).not.toContain(">Remove<");
    }
    expect(render({ install: "blocked-managed" })).toContain(
      "command-line install of SpecWithCode",
    );
  });

  it("refuses from a disk image with the reason and no button", () => {
    const html = render({ unavailable: "temporary-location" });
    expect(html).toContain("Move SpecWithCode to Applications");
    expect(html).not.toContain("Install command-line tool");
  });

  it("offers Add to PATH on Windows when the PATH step did not happen", () => {
    const state = {
      platform: "win32" as const,
      install: "installed" as const,
      pathLine: null,
      startupFile: null,
    };
    expect(render({ ...state, onPath: "no" })).toContain(">Add to PATH<");
    expect(render({ ...state, onPath: "yes" })).not.toContain("Add to PATH");
  });

});
