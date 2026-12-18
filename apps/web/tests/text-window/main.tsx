// Text window rows from Settings > Persi Jarvis > More options (increment 1909).
// The fixture keeps its settings in memory.
//   ?scene=default|custom&theme=light|dark
// verify.mjs asserts the text and screenshots each scene. Saving changes only this page's state.
import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { LiveAgentTextWindowRows } from "../../src/components/settings/LiveAgentTextWindowRows";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
for (const element of [document.documentElement, document.body]) {
  element.style.background = "var(--background)";
}
const custom = params.get("scene") === "custom";

const START: LiveAgentConfig = custom
  ? {
      ...LIVE_AGENT_DEFAULT_CONFIG,
      enabled: true,
      textWindow: true,
      textFont: "Georgia",
      textSize: 96,
    }
  : { ...LIVE_AGENT_DEFAULT_CONFIG, enabled: true };

function Page() {
  const [config, setConfig] = useState(START);
  const save = async (patch: LiveAgentConfigPatch) => {
    setConfig((current) => ({ ...current, ...patch }) as LiveAgentConfig);
    (window as unknown as { saved: LiveAgentConfigPatch[] }).saved.push(patch);
    return true;
  };
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <LiveAgentTextWindowRows config={config} busy={false} save={save} />
    </div>
  );
}

(window as unknown as { saved: LiveAgentConfigPatch[] }).saved = [];
createRoot(document.getElementById("root")!).render(<Page />);
