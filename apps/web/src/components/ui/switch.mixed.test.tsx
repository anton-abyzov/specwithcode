import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { Switch } from "./switch";

describe("Switch mixed state", () => {
  it("is a plain switch when the targets agree", () => {
    const html = renderToStaticMarkup(<Switch checked aria-label="Auto-pull" />);
    expect(html).not.toContain("switch-mixed");
  });

  it("names how many machines are on and explains a click", () => {
    const html = renderToStaticMarkup(
      <Switch
        mixed
        checked={false}
        aria-label="Auto-pull"
        mixedWords={{
          label: "On for {on} of {total} machines",
          labelValues: { on: 1, total: 2 },
          hint: "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.",
          hintValues: { onNames: "M4", offNames: "M5" },
        }}
      />,
    );
    expect(html).toContain("On for 1 of 2 machines");
    expect(html).toContain(
      "Your machines differ: on for M4, off for M5. Switching sets it on for every machine.",
    );
  });

  it("says Differs when the caller cannot name the targets", () => {
    const html = renderToStaticMarkup(<Switch mixed checked={false} aria-label="Crash reports" />);
    expect(html).toContain("Differs");
    expect(html).toContain("Switching sets the same value on all of them.");
  });
});
