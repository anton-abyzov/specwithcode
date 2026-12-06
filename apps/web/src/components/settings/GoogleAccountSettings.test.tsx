import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { GoogleAccountCapabilitiesOverview } from "./GoogleAccountCapabilitiesOverview";
import { GooglePercyAccessSection } from "./GooglePercyAccessSection";

describe("GoogleAccountCapabilitiesOverview", () => {
  it("separates Read mail from Draft replies and explains Google vs SpecWithCode boundaries", () => {
    const html = renderToStaticMarkup(
      <GoogleAccountCapabilitiesOverview
        connected={true}
        grantedServices={["gmail", "calendar", "drive"]}
      />,
    );

    expect(html).toContain("What Google lets SpecWithCode do");
    expect(html).toContain("Read mail");
    expect(html).toContain("Draft replies (you send)");
    expect(html).toContain("gmail.readonly");
    expect(html).toContain("gmail.compose");
    expect(html).toContain("Google has no draft-only scope");
    expect(html).toContain("Requires Read mail");
    expect(html).toContain("Google does not grant:");
    expect(html).toContain("SpecWithCode blocks:");
    expect(html).toContain("Stays on this machine:");
    expect(html).toContain("How permissions stack");
    expect(html).toContain("An agent can use a capability only when every gate above it is on.");
    // Three read-only capabilities granted, Draft replies not granted.
    expect(html.match(/>Granted</g)).toHaveLength(3);
    expect(html.match(/>Not granted</g)).toHaveLength(1);
  });

  it("shows read-only and draft-approval badges before an account is connected", () => {
    const html = renderToStaticMarkup(
      <GoogleAccountCapabilitiesOverview connected={false} grantedServices={[]} />,
    );

    expect(html.match(/>Read-only</g)).toHaveLength(3);
    expect(html).toContain(">Drafts + your Send click<");
  });
});

describe("GooglePercyAccessSection", () => {
  it("explains cross-machine Percy sharing when enabled while keeping Google tokens local", () => {
    const html = renderToStaticMarkup(
      <GooglePercyAccessSection
        percyShared={true}
        assistantCount={1}
        grantedServices={["gmail", "calendar"]}
        settingsHref="/settings/general#percy-shared"
        rows={<li>Percy row</li>}
      />,
    );

    expect(html).toContain("Starts with read-only access");
    expect(html).toContain("Use my Percy across machines");
    expect(html).toContain(">On<");
    expect(html).toContain("memory, instructions, name, attached repos, and chat list sync");
    expect(html).toContain(
      "Your Google sign-in token and these access switches stay on this machine",
    );
    expect(html).toContain("/settings/general#percy-shared");
  });

  it("explains local-only Percy state when cross-machine sharing is off", () => {
    const html = renderToStaticMarkup(
      <GooglePercyAccessSection
        percyShared={false}
        assistantCount={1}
        grantedServices={["gmail"]}
        settingsHref="/settings/general#percy-shared"
        rows={<li>Percy row</li>}
      />,
    );

    expect(html).toContain(">Off<");
    expect(html).toContain("Percy stays only on this machine.");
  });
});
