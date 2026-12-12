// Settings > Models > Tracks rows over fictional providers (1807): the real Tracks page, so
// each row's Ultracode, effort and speed controls render as the app draws them.
// The verifier freezes the clock and the time zone. Nothing here talks to a server.
import { createRoot } from "react-dom/client";

import { ModelTracksSettings } from "../../src/components/settings/ModelTracksSettings";
import { setLocalePreference } from "../../src/i18n";
import "./fixture.css";

document.documentElement.classList.toggle(
  "dark",
  new URLSearchParams(location.search).get("theme") === "dark",
);
setLocalePreference("en");

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto flex max-w-5xl flex-col gap-4 p-6" data-fixture-ready>
    <h1 className="text-lg font-semibold">Tracks</h1>
    <ModelTracksSettings sources={false} />
  </main>,
);
