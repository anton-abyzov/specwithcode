import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { projectIconTileClassName } from "../projectIconColors";
import { ProjectMonogram } from "./ProjectMonogram";

describe("ProjectMonogram", () => {
  it("draws the letters at their own width on the project's colour tile", () => {
    for (const text of ["WM", "S"]) {
      const markup = renderToStaticMarkup(<ProjectMonogram text={text} color="emerald" />);

      expect(markup).toContain(`>${text}</text>`);
      expect(markup).toContain(projectIconTileClassName("emerald"));
      expect(markup).not.toMatch(/textLength|lengthAdjust/i);
    }
  });
});
