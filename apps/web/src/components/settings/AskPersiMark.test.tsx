import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { PersiMark } from "../PersiMark";
import { CHEVRON, MOON, ORBIT, PLANET, PLANET_RIM, UNDERSCORE } from "./askPersiMarkPaths";

// PersiMark.tsx is generated from the brand masters. If they change, the split copy must follow.
it("splits the generated Persi mark without changing any outline", () => {
  const outlines = [
    ...renderToStaticMarkup(<PersiMark ground="light" />).matchAll(/ d="([^"]+)"/g),
  ].map((match) => match[1]);
  expect(outlines).toEqual([ORBIT, CHEVRON + UNDERSCORE, MOON, PLANET_RIM, PLANET]);
});
