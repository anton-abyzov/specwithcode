import { renderToStaticMarkup } from "react-dom/server";
import { assert, describe, it } from "vite-plus/test";

import { ModApproveAction, modApproveBlocked } from "./ModApproveAction";

describe("approving a mod in Settings > Mods", () => {
  it("is blocked only for a session the machine does not count as a person", () => {
    assert.isFalse(modApproveBlocked("person"));
    // A window opened with the service's startup link, and anything else that is not a person.
    assert.isTrue(modApproveBlocked("code"));
    assert.isTrue(modApproveBlocked("system"));
    // Not known yet, or an older service: the machine still refuses on its own.
    assert.isFalse(modApproveBlocked(null));
    assert.isFalse(modApproveBlocked(undefined));
  });

  it("says where to approve and disables Approve when blocked", () => {
    const html = renderToStaticMarkup(<ModApproveAction blocked onApprove={() => {}} />);
    assert.include(html, "data-mod-approve-blocked");
    assert.include(html, "Only a person can approve a mod");
    assert.include(html, "desktop app");
    assert.include(html, "pair this window or a phone");
    assert.match(html, /<button[^>]*\sdisabled=""[^>]*>Approve<\/button>/u);
  });

  it("offers a working Approve and no note to a person", () => {
    const html = renderToStaticMarkup(<ModApproveAction blocked={false} onApprove={() => {}} />);
    assert.notInclude(html, "data-mod-approve-blocked");
    assert.notInclude(html, "Only a person can approve a mod");
    assert.match(html, /<button[^>]*>Approve<\/button>/u);
    assert.notMatch(html, /<button[^>]*\sdisabled=""/u);
  });
});
