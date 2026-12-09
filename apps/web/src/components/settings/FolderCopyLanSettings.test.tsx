import { DEFAULT_SERVER_SETTINGS, folderCopyLanGateOpen } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { FolderCopyLanSettingsView } from "./FolderCopyLanSettings";

const render = (open: boolean) =>
  renderToStaticMarkup(
    <FolderCopyLanSettingsView open={open} checked={false} onChange={() => {}} />,
  );

describe("the local network copy setting (1334 S-11)", () => {
  it("is off by default and hidden while the review gate is closed", () => {
    expect(DEFAULT_SERVER_SETTINGS.folderCopyOverLan).toBe(false);
    for (const platform of ["darwin", "win32", "linux"])
      expect(folderCopyLanGateOpen(platform)).toBe(false);
    expect(render(false)).toBe("");
  });

});
