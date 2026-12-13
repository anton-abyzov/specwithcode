// Settings > Models > Tracks over fictional providers (1804): the real provider cards on top,
// the real tracks and Sources order under them. `?theme=dark` for the dark theme.
// The verifier freezes the clock and the time zone. Nothing here talks to a server.
import { createRoot } from "react-dom/client";

import type { EnvironmentPresentation } from "../../src/state/environments";
import { ModelProviderStrip } from "../../src/components/settings/ModelProviderStrip";
import { ModelTracksSettings } from "../../src/components/settings/ModelTracksSettings";
import { setLocalePreference } from "../../src/i18n";
import { fixtureEnvironment } from "./mocks";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
setLocalePreference("en");

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto flex max-w-5xl flex-col gap-4 p-6" data-fixture-ready>
    <h1 className="text-lg font-semibold">Tracks</h1>
    <ModelProviderStrip environment={fixtureEnvironment as unknown as EnvironmentPresentation} />
    <ModelTracksSettings />
  </main>,
);
