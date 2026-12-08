// The real usage banner over fictional accounts, at sidebar width: the owner's case of
// December 8, 2026 (two "Claude Ultra" lines, two more counted). No server, no accounts.
import { createRoot } from "react-dom/client";
import type { QuotaAlert } from "@specweave-studio/shared/quotaAlerts";
import { QuotaAlertBanner } from "../../src/components/usage/alerts/QuotaAlertBanner";
import { FIXTURE_ALERTS, FIXTURE_NOW, fixtureBannerProps } from "./cases";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const width = Number(params.get("width") ?? 260);

function Fixture() {
  return (
    <div style={{ width, paddingTop: 8 }} className="bg-sidebar" data-fixture-ready="">
      <QuotaAlertBanner
        alerts={FIXTURE_ALERTS as QuotaAlert[]}
        now={FIXTURE_NOW}
        onOpen={() => undefined}
        onDismiss={() => undefined}
        {...fixtureBannerProps()}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
