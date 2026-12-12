import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { Switch } from "./switch";

describe("Switch mixed state", () => {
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
});
