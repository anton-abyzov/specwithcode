import { expect, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId, ThreadId } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { personalContinuationEvents } from "../orchestration-v2/personalContinuationHistory.ts";
import { hasLocalContinuationReference } from "./personalContinuationReferences.ts";
import {
  checkSnapshot,
  readSnapshot,
  type ConversationRecords,
} from "./personalContinuationSnapshot.ts";

const threadId = ThreadId.make("trip");
const projectId = ProjectId.make("personal");
const now = DateTime.makeUnsafe("2026-12-14T00:00:00.000Z");
const createdAt = DateTime.formatIso(now);
const title = "Weekend plans";
const question = { role: "user" as const, text: "What time?", createdAt, attachments: [] };
const snapshot = (text: string) => ({
  title,
  revision: "a".repeat(64),
  messages: [question, { role: "assistant" as const, text, createdAt, attachments: [] }],
});

// Real projection payloads from a prior copy. Preview must validate its visible
// item text, even when the backing message row still has a different answer.
function records(text: string): ConversationRecords {
  const events = personalContinuationEvents({
    threadId,
    projectId,
    title,
    now,
    modelSelection: { model: "source", instanceId: ProviderInstanceId.make("codex") },
    messages: snapshot(text).messages,
  });
  const created = events[0];
  if (created?.type !== "thread.created") throw new Error("Missing thread");
  return {
    thread: created.payload,
    messages: events.flatMap((event) =>
      event.type === "message.updated" ? [{ ...event.payload, text: "older reply" }] : [],
    ),
    turnItems: events.flatMap((event) =>
      event.type === "turn-item.updated" ? [event.payload] : [],
    ),
    runs: [],
    attempts: [],
    nodes: [],
  };
}

const local = [
  "~~/tmp/itinerary.png~~",
  "[link](https://persi.dev)/tmp/after.png",
  "[x](https://example.org)~~/tmp/a.png~~",
  "![hotel](https://example.org/map.png)/var/tmp/location.pdf",
  "~~C:\\Users\\me\\day.png~~",
  "~~C:\\_photo\\-trip.png~~",
  "[x](https://example.org)C:\\+photos\\@today.png",
  "~~&#47;tmp&#47;itinerary.png~~",
  "~~%2Ftmp%2Fhotel.png~~",
  "~~`/tmp/itinerary.png`~~",
  "[trip][ref]/tmp/map.png\n\n[ref]: https://example.org",
  "| Trip | Date |\n| --- | --- |\n| ~~/tmp/booking.png~~ | Sunday |",
  "-       ~~/tmp/booking.png~~",
  "![Trip](/tmp/itinerary.png)",
  "![Trip](trip.png)",
  "![Trip](example.com/trip.png)",
  '[hotel](<notes/room booking.pdf> "map")',
  "[schedule](../report.md#dates)",
  "[screen](file:///Users/me/trip.png)",
  "![photo][pic]\n\n[pic]:\n  <relative.png>",
  "[map][]\n\n[map]: trip.md",
  "![photo](attachment:old-image-id)",
  "[report](studio://app/artifact?path=report.pdf)",
  "![Trip](/api/assets/path?sig=old)",
  "<swc-file://open/notes.md>",
  "<file:relative.png>",
  "asset://attachment/photo",
  "local-asset://resources/old",
  "specwithcode://app/artifact?path=notes.md",
  "media-file:photo.png",
  "studio-context://v1/file/unbound",
  "sandbox:/mnt/data/map",
  "Photo at `/tmp/itinerary.png`", // firstUnembeddedMedia and iOS fallback
  "Done: `/Trip report/arrival.mp4`",
  "Open `plan.pdf` and `Dockerfile`",
  "File list\n\n```text\ncover.png\nreadme.md\n```",
  "Files\n\n    journey.mov",
  "Open `\nphoto.png\n`",
  "> ```text\n> booking.pdf\n> ```",
  "See `README:15` or `src/README:15`",
  "See /Volumes/Archive/booking.pdf",
  "See \\/tmp\\/booking.pdf",
  "See `/README`",
  "Open `photos/{one,two}.png`",
  "Open `data/{one,two}.ts`",
  "See /home/guest/.config/calendar",
  "See ~/Downloads/booking.png",
  "See ./arrival",
  "Source is trip/photos/map.webp",
  "See C:\\Users\\me\\photo.jpg",
  "See `D:/Photos/hotel.mp4`",
  "\\\\server\\photos\\file.jpg",
  "![map](%2Ftmp%2Fcalendar.png)",
  "`%252Ftmp%252Fphoto.png`",
  "`&sol;tmp&sol;day.png`",
  "See &#47;tmp&#x2f;itinerary.png",
  "fi&#108;e&colon;trip.png",
  "![map](https%3A%2F%2Fexample.org%2Fmap.png)",
  "![map](http://localhost:1234/api/assets/foo)",
  "<IMG SRC=trip.png>",
  "<a HREF = 'notes.md'>notes</a>",
  "<picture><source srcset='local.png 2x'></picture>",
  '<video poster="map.jpg"></video>',
  '<img src="https://example.org/one.png" data-local-src="two.png">',
  ':codex-file-citation[Report]{path="report.md"}',
];

it.effect.each(local)("stops preview and peer admission for %s", (text) =>
  Effect.gen(function* () {
    const preview = yield* Effect.flip(readSnapshot(records(text), threadId, projectId, "unused"));
    expect(preview.message).toContain("attach the files directly");
    const received = yield* Effect.flip(checkSnapshot(snapshot(text)));
    expect(received.message).toEqual(preview.message);
  }),
);

it.effect(
  "checks user text, title and the attachment labels given to the first provider session",
  () =>
    Effect.gen(function* () {
      const base = snapshot("Saturday");
      const text = "/tmp/private.png";
      for (const value of [
        { ...base, title: text },
        { ...base, messages: [{ ...question, text }] },
        {
          ...base,
          messages: [
            {
              ...question,
              attachments: [
                {
                  type: "image" as const,
                  name: "%2Ftmp%2Fprivate.png",
                  mimeType: "image/png",
                  data: "iVBORw0KGgo=",
                },
              ],
            },
          ],
        },
      ]) {
        const error = yield* Effect.flip(checkSnapshot(value));
        expect(error.message).toContain("attach the files directly");
      }
    }),
);

it.effect("retains ordinary conversation, external links, and the actual attachment's label", () =>
  Effect.gen(function* () {
    const text = [
      "Our plan.png and the file: Trip itinerary.pdf",
      "Choose 12/14/2026 or 12/16? Check A/B and 24/7, then /compact.",
      "See persi.dev/photos/route.png and www.example.com/our/guide.pdf.",
      "~~Trip postponed~~ and **[hotel](https://example.org/rooms)**",
      "[flight](https://air.example/reservations/today.pdf?view=1)",
      "![map](https://example.org/our%20hotel.png)",
      "[Notes](https://example.org/view?src=booking)",
      "![remote](//cdn.example.org/photos/holiday.png)",
      "![photo][hotel]\n\n[hotel]: <https://hotel.example/photo.jpg>",
      "<img src='https://example.com/holiday.png'>",
      "[Email](mailto:me@example.net) or [call](tel:123456789)",
      "Use `/compact` for summaries, or describe `run.ts`.",
      "Try `gpt-6.3` or `https://example.org/trip.png`.",
    ].join("\n");
    const result = yield* readSnapshot(records(text), threadId, projectId, "unused");
    expect(result.snapshot.messages[1]?.text).toEqual(text);
    const base = snapshot(text);
    const withImage = {
      ...base,
      messages: [
        {
          ...question,
          text: "Our plan.png",
          attachments: [
            {
              type: "image" as const,
              name: "plan.png",
              mimeType: "image/png",
              data: "iVBORw0KGgo=",
            },
          ],
        },
      ],
    };
    expect((yield* checkSnapshot(withImage)).attachmentCount).toBe(1);
  }),
);

it("handles long messages and deeply encoded targets conservatively", () => {
  for (const delimiter of ["a", "`", "_", "=a/b", "studio-"]) {
    expect(hasLocalContinuationReference(delimiter.repeat(500_000))).toBe(false);
  }
  expect(hasLocalContinuationReference("A short sentence.\n".repeat(80_000))).toBe(false);
  expect(hasLocalContinuationReference("%252525252Fhome/user/photo.jpg")).toBe(true);
  expect(
    hasLocalContinuationReference(
      "a thought ".repeat(80_000) + "[map](https://example.org/map.png)",
    ),
  ).toBe(false);
  expect(hasLocalContinuationReference("[".repeat(200_000) + "~~/tmp/hidden.png~~")).toBe(true);
  expect(hasLocalContinuationReference("~~/folder/a" + ".".repeat(320_000) + "x~~")).toBe(true);
});
