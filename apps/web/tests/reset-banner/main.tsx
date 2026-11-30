// The Usage page's full-reset banner over fictional resets. Query:
//   ?theme=light|dark   ?confirm=1 opens the confirmation
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ResetExpiryBannerView } from "../../src/components/usage/alerts/ResetExpiryBanner";
import { resetBannerModel } from "../../src/components/usage/alerts/resetBanner.logic";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const model = resetBannerModel({
  expiring: [
    { id: "c1", expiresAt: "2026-11-30T20:15:00.000Z" },
    { id: "c2", expiresAt: "2026-12-01T22:44:00.000Z" },
  ],
  available: 4,
  laterExpiresAt: Date.parse("2026-12-12T22:38:00.000Z"),
  weekly: { usedPercent: 61, resetsAt: Date.parse("2026-12-03T15:19:00.000Z") },
  clock: {
    now: Date.parse("2026-11-30T18:19:00.000Z"),
    timeZone: "America/New_York",
    locale: "en-US",
  },
})!;

function Fixture() {
  const [confirming, setConfirming] = useState(params.get("confirm") === "1");
  return (
    <div style={{ padding: 24, maxWidth: 1100 }}>
      <ResetExpiryBannerView
        label="Codex Pro · owner@example.com"
        model={model}
        confirming={confirming}
        onConfirmingChange={setConfirming}
        onUse={() => setConfirming(false)}
      />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
