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
function records(text: string, turns = 1): ConversationRecords {
  const events = personalContinuationEvents({
    threadId,
    projectId,
    title,
    now,
    modelSelection: { model: "source", instanceId: ProviderInstanceId.make("codex") },
    messages: Array.from(
      { length: turns },
      (_, index) => snapshot(index === 0 ? text : "Saturday").messages,
    ).flat(),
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
  "See `\\tmp\\itinerary.png#map`",
  "See `\\etc\\hosts`",
  "See `\\etc\\hosts?color=blue`",
  "See `\\tmp/mixed\\report.pdf#L12`",
  "See `` \\tmp\\trip.png#map ``",
  "See `\\etc\\hosts:3 – 5`",
  "See `\\var\\log\\today`, `:12-17`",
  "See `photos/`, `trip-?.png`",
  "See `{README,LICENSE}`",
  "See `{dist,output}/`",
  "See `README` or `CODEOWNERS`",
  "See `{diary,itinerary}.pdf`",
  "See `day-{01..04}.pdf`",
  "```text\n\\tmp\\itinerary.png#map\n\\etc\\hosts\n```",
  "~~~plaintext\n\\etc\\ho\u200Bsts\n~~~",
  "    \\etc\\hosts",
  "> ```txt\n> \\etc\\hosts\n> ```",
  "-       `\\etc\\hosts`",
  "`~\\private\\hosts`",
  "`docs\\plans.md#here`",
  "`plan.pdf:14 – 20`",
  "`\\tmp\\Caf%C3%A9.png#preview`",
  "[`\\etc\\hosts`](https://example.org/media/Travel%20photos/file.jpg)",
  "[~~/tmp/map.png~~](https://example.org/photos/a%20b/c.jpg)",
  "![~~/tmp/label.png~~](https://example.org/photos/a%20b/c.jpg)",
  "![~~/tmp/label.png~~][trip]\n\n[trip]: https://example.org/Travel%20photos/a.jpg",
  "[~~/tmp/label.png~~][trip]\n\n[trip]: https://example.org/Travel%20photos/a.jpg",
  "https://example.org/photos/a%20b/c.jpg `\\etc\\hosts`",
  "https://example.org/photos/a%20b/c.jpg /tmp/after.png",
  "[trip](https://example.org/photos/a%20b/c.jpg)/tmp/after.png",
  "[trip](https://example.org/photos/a%20b/c.jpg)~~/tmp/after.png~~",
  "[trip](https://example.org/photos/a%20b/c.jpg)![other](relative.png)",
  "<https://example.org/photos/a%20b/c.jpg>~/Photos/after.png",
  "[report](https://localhost.:4500/photos/a%20b/c.jpg)",
  "[report](https://assets.localhost/photos/a%20b/c.jpg)",
  "//cdn.example.org/Travel%20photos/file.jpg(/tmp/after.png)",
  "//cdn.example.org/Travel%20photos/file.jpg~~C:\\+photos\\@today.png~~",
  "http://127.1/private.png",
  "See http://localhost, then reload.",
  "https://127.8.9.10:3000/private.png",
  "https://%31%32%37.0.0.1/photos/a%20b/c.jpg",
  "http://2130706433/local",
  "http://0x7f000001/local",
  "https://0.0.0.0/local",
  "https://[::1]/photos/a%20b/c.jpg",
  "https://[::ffff:127.0.0.1]/photos/a%20b/c.jpg",
  "![map](https://example.org@localhost/photos/a%20b/c.jpg)",
  "![map](//127.0.0.1/photos/a%20b/c.jpg)",
  "![map](//server/share/map.png)",
  "![map](https:///tmp/local.png)",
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

it.effect("retains 376 messages with an encoded external URL and unchanged query text", () =>
  Effect.gen(function* () {
    const text = [
      "https://example.org/media/Travel%20photos/file.jpg",
      "[Map](https://example.org/media/Travel%20photos/file.jpg?q=NY%20times&src=photos/a.jpg)",
      "![Photo](https://example.org/%2e%2e/x.png)",
      "![Photo](//cdn.example.org/Travel%20photos/room.jpg)",
      "`https://example.org/media/Travel%20photos/file.jpg`",
      "https://example.org/map?q=one%20two&next=%2Fnew%2Ftrip.png#gallery",
      "https://example.org:443/photos/?date=12%2F14&crop=100x100",
      "https://example.org/room_(hotel)/map%20file/new.jpg",
      "https://example.org/?filters[0]=2026-12-14&src=photos/a.png",
      "https://example.org/search?img=(room)&src=folder/img.png",
      "https://example.org/Travel%20photos/Joe's%20trip/file.jpg",
      "`/compact`, `/boot`, `gpt-6.3` and `run.ts`",
    ].join("\n");
    const preview = yield* readSnapshot(records(text, 188), threadId, projectId, "unused");
    expect(preview.messageCount).toBe(376);
    expect(preview.skippedCount).toBe(0);
    expect(preview.snapshot.messages[1]?.text).toBe(text);
    expect((yield* checkSnapshot(preview.snapshot)).digest).toBe(preview.digest);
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
  expect(hasLocalContinuationReference("https://example.org" + ".".repeat(50_000) + "x")).toBe(
    true,
  );
  expect(hasLocalContinuationReference("today // tomorrow")).toBe(false);
  expect(hasLocalContinuationReference("[".repeat(200_000) + "~~/tmp/hidden.png~~")).toBe(true);
  expect(hasLocalContinuationReference("~~/folder/a" + ".".repeat(320_000) + "x~~")).toBe(true);
});
