import type { ResetAnnouncement } from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ResetAnnouncements } from "./ResetAnnouncements";
import { alertingAnnouncements, announcementDriver } from "./resetAnnouncementsState";

const now = Date.parse("2026-11-14T20:00:00.000Z");
const DAY = 24 * 60 * 60_000;

const post = (index: number, extra: Partial<ResetAnnouncement> = {}): ResetAnnouncement =>
  ({
    id: `post-${index}`,
    provider: "codex",
    kind: "full_reset",
    headline: `Codex resets limits, post ${index}`,
    sourceUrl: `https://x.com/example/status/${index}`,
    publishedAt: new Date(now - index * DAY).toISOString(),
    ...extra,
  }) as ResetAnnouncement;

const render = (announcements: readonly ResetAnnouncement[], extra: object = {}) =>
  renderToStaticMarkup(
    <ResetAnnouncements
      announcements={announcements}
      checkedAt={now}
      enabled
      now={now}
      {...extra}
    />,
  );

describe("ResetAnnouncements", () => {
  it("marks a recorded post unverified, keeps it out of alerts and out of the stale check", () => {
    const recorded = post(0, { origin: "recorded" });
    const html = render([recorded, post(20)]);
    expect(html).toContain("Read by your routine, not verified");
    // A fresh recording does not hide that the feed itself went quiet.
    expect(html).toContain("It may have stopped updating.");
    expect(render([post(1)])).not.toContain("not verified");
    expect(alertingAnnouncements({ announcements: [recorded, post(1)], enabled: true })).toEqual([
      post(1),
    ]);
    expect(alertingAnnouncements({ announcements: [post(1)], enabled: false })).toEqual([]);
    expect(alertingAnnouncements(null)).toEqual([]);
  });

  it("maps a feed's provider to the driver whose accounts it concerns", () => {
    expect(announcementDriver("codex")).toBe("codex");
    expect(announcementDriver("Claude")).toBe("claudeAgent");
    expect(announcementDriver("unknown")).toBeNull();
    expect(announcementDriver("__proto__")).toBeNull();
    expect(announcementDriver("toString")).toBeNull();
  });
});
