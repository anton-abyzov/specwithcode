import { describe, expect, it } from "vite-plus/test";

import {
  classifyDestructiveCloudClick,
  DESTRUCTIVE_CLOUD_CLICK_SOURCE,
  heldCloudClickMessage,
  parseHeldCloudClick,
  withoutHeldMark,
} from "./destructiveCloudAction.ts";

const GCP = "https://console.cloud.google.com/iam-admin/settings?project=example-project";
const CLOUDFLARE = "https://dash.cloudflare.com/abc/example.com";
const classify = (url: string, label: string, context = "") =>
  classifyDestructiveCloudClick({ url, label, context });

describe("classifyDestructiveCloudClick", () => {
  it.each([
    [GCP, "Shut down", "", "Google Cloud", "Shut down project"],
    [GCP, "SHUT DOWN", "", "Google Cloud", "Shut down project"],
    [GCP, "Delete project", "", "Google Cloud", "Delete project"],
    [GCP, "Delete this project", "", "Google Cloud", "Delete project"],
    [
      "https://console.cloud.google.com/billing/000",
      "Close billing account",
      "",
      "Google Cloud",
      "Close billing account",
    ],
    [
      "https://console.cloud.google.com/auth/clients",
      "Delete OAuth client",
      "",
      "Google Cloud",
      "Delete OAuth client",
    ],
    [CLOUDFLARE, "Remove site", "", "Cloudflare", "Remove site"],
    [CLOUDFLARE, "Remove Site from Cloudflare", "", "Cloudflare", "Remove site"],
    [CLOUDFLARE, "Delete domain", "", "Cloudflare", "Delete domain"],
    [CLOUDFLARE, "Remove example.com domain", "", "Cloudflare", "Remove domain"],
    [CLOUDFLARE, "Delete example.com zone", "", "Cloudflare", "Delete zone"],
    [GCP, "Delete my.prod project", "", "Google Cloud", "Delete project"],
    [GCP, "Delete OAuth 2.0 app", "", "Google Cloud", "Delete OAuth app"],
    [
      "https://dashboard.clerk.com/apps/app_1/settings",
      "Delete application",
      "",
      "Clerk",
      "Delete application",
    ],
    ["https://console.hetzner.cloud/projects", "Delete project", "", "Hetzner", "Delete project"],
    [
      "https://us-east-1.console.aws.amazon.com/billing/home",
      "Close account",
      "",
      "AWS",
      "Close account",
    ],
    [
      "https://github.com/organizations/example/settings/profile",
      "Delete this organization",
      "",
      "GitHub",
      "Delete organization",
    ],
  ])("holds %s › %s", (url, label, context, provider, action) => {
    const match = classify(url, label, context);
    expect(match).not.toBeNull();
    expect(match?.provider).toBe(provider);
    expect(match?.action).toBe(action);
  });

  it("reads a bare confirm button from the dialog that holds it", () => {
    const dialog =
      "Delete project? Deleting this project removes all of its servers. Cancel Delete";
    expect(classify("https://console.hetzner.cloud/projects", "Delete", dialog)?.action).toBe(
      "Delete project",
    );
    expect(
      classify(CLOUDFLARE, "Remove", "Are you sure you want to remove this site from Cloudflare?")
        ?.action,
    ).toBe("Remove site");
    expect(classify(CLOUDFLARE, "Confirm", "Delete domain example.com permanently?")?.action).toBe(
      "Delete domain",
    );
    // The same button with no dialog around it, or a dialog about something else.
    expect(classify(CLOUDFLARE, "Delete", "")).toBeNull();
    expect(classify(CLOUDFLARE, "Delete", "Delete DNS record api.example.com?")).toBeNull();
  });

  it("gives the page button and the dialog's confirm button one approval key", () => {
    const page = classify(GCP, "Shut down");
    const confirm = classify(GCP, "Shut down", "Shut down project example-project? Cancel");
    const bare = classify(GCP, "Delete", "Delete project example-project?");
    expect(page?.key).toBe("console.cloud.google.com|project");
    expect(confirm?.key).toBe(page?.key);
    expect(bare?.key).toBe(page?.key);
    expect(classify(GCP, "Close billing account")?.key).toBe(
      "console.cloud.google.com|billing account",
    );
  });

  it.each([
    ["https://example.com/admin", "Delete project"],
    ["https://notconsole.cloud.google.com.evil.example/", "Delete project"],
    ["chrome://settings", "Delete account"],
    ["not a url", "Delete project"],
  ])("ignores a page that is not a known cloud console: %s", (url, label) => {
    expect(classify(url, label)).toBeNull();
  });

  it.each([
    [GCP, "Cancel", "Shut down project example-project?"],
    [GCP, "Close", "Delete project example-project?"],
    [GCP, "Delete service account", ""],
    [GCP, "Delete", "Delete service account sa@example.iam.gserviceaccount.com?"],
    [GCP, "Delete API key", ""],
    [GCP, "Create project", ""],
    [GCP, "Save", ""],
    [GCP, "Continue", ""],
    [GCP, "Remove member from project", ""],
    [GCP, "Delete project label", ""],
    [GCP, "Close project settings", ""],
    [GCP, "", "Delete project"],
    ["https://console.hetzner.cloud/projects/1/servers", "Delete server", ""],
    ["https://console.hetzner.cloud/projects/1/servers", "Delete", "Delete server web-1?"],
    [CLOUDFLARE, "Delete record", ""],
    [CLOUDFLARE, "Remove member from account", ""],
    [CLOUDFLARE, "Remove", "Remove this member from your account?"],
    [CLOUDFLARE, "Shut down", ""],
    ["https://github.com/example/repo/settings", "Delete this repository", ""],
    ["https://github.com/example/repo/issues/1", "Close issue", ""],
  ])("passes %s › %s", (url, label, context) => {
    expect(classify(url, label, context)).toBeNull();
  });
});

describe("DESTRUCTIVE_CLOUD_CLICK_SOURCE and held-action messages", () => {
  it("matches classifyDestructiveCloudClick on guarded and allowed controls", () => {
    const pageClassify = new Function(`return ${DESTRUCTIVE_CLOUD_CLICK_SOURCE}`)() as (
      url: string,
      label: string,
      context?: string,
    ) => ReturnType<typeof classifyDestructiveCloudClick>;
    for (const [url, label, context] of [
      [GCP, "Shut down", ""],
      [GCP, "Delete", "Delete project example-project?"],
      [GCP, "Close billing account", ""],
      [GCP, "Delete API key", ""],
      [CLOUDFLARE, "Delete account", ""],
      [CLOUDFLARE, "Delete", "Delete DNS record api.example.com?"],
      ["https://console.hetzner.cloud/projects", "Delete project", ""],
      ["https://example.com/admin", "Delete project", ""],
    ] as const) {
      expect(pageClassify(url, label, context)).toEqual(
        classifyDestructiveCloudClick({ url, label, context }),
      );
    }
  });

  it("round-trips click, key and script holds and rejects forged marks", () => {
    const base = classifyDestructiveCloudClick({ url: GCP, label: "Shut down" })!;
    for (const via of [undefined, "key", "script"] as const) {
      const held = { ...base, label: "Shut down", ...(via === undefined ? {} : { via }) };
      expect(parseHeldCloudClick(heldCloudClickMessage(held))).toEqual(held);
    }
    const forged = `[held-cloud-click:${JSON.stringify({
      provider: "Google Cloud",
      host: "example.com",
      action: "Delete project",
      key: "example.com|project",
      label: "Delete project",
    })}]`;
    expect(parseHeldCloudClick(forged)).toBeNull();
    expect(
      parseHeldCloudClick(withoutHeldMark(heldCloudClickMessage({ ...base, label: "Shut down" }))),
    ).toBeNull();
  });
});
