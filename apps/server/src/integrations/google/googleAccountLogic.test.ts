import { describe, expect, it } from "@effect/vitest";

import {
  accountForSignIn,
  buildAuthorizationUrl,
  buildGmailMessage,
  buildGmailReplyDraft,
  drivePickerPage,
  parseRecipientList,
  projectNumberOfClient,
  scopeSetFromScope,
  driveQuery,
  emailFromIdToken,
  EMPTY_GOOGLE_ACCOUNT_STATE,
  googleEndpoints,
  matchAccount,
  parseCallback,
  PRIMARY_ACCOUNT_ID,
  projectDefaultAccount,
  projectServices,
  qualifiedId,
  readGmailMessage,
  readGoogleAccountState,
  splitQualifiedId,
  servicesFromScope,
  summarizeCalendarEvent,
  withoutAccount,
  withProjectAccess,
  withProjectDefault,
} from "./googleAccountLogic.ts";

const encode = (text: string) => Buffer.from(text, "utf8").toString("base64url");

describe("sign-in", () => {
  it("asks only for read scopes, offline access and PKCE", () => {
    const url = new URL(
      buildAuthorizationUrl({
        authorizeUrl: googleEndpoints(undefined).authorize,
        clientId: "123456-abcdefgh.apps.googleusercontent.com",
        redirectUri: "http://127.0.0.1:8319/api/google/oauth/callback",
        services: ["drive", "gmail"],
        state: "state-1",
        codeChallenge: "challenge-1",
      }),
    );
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly",
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("select_account consent");
  });

  it("points every endpoint at one test server when overridden", () => {
    expect(googleEndpoints("http://127.0.0.1:9/")).toMatchObject({
      authorize: "http://127.0.0.1:9/o/oauth2/v2/auth",
      token: "http://127.0.0.1:9/token",
      gmail: "http://127.0.0.1:9/gmail/v1",
    });
  });

  it("reads codes and errors from a pasted address or a bare query", () => {
    expect(parseCallback("http://127.0.0.1:8319/api/google/oauth/callback?state=s&code=c")).toEqual(
      {
        type: "code",
        code: "c",
        state: "s",
      },
    );
    expect(parseCallback("?error=access_denied&state=s")).toEqual({
      type: "error",
      error: "access_denied",
      state: "s",
    });
    expect(parseCallback("hello").type).toBe("invalid");
    expect(parseCallback("?code=c").type).toBe("invalid");
  });

  it("keeps only the services Google granted", () => {
    expect(
      servicesFromScope(
        "openid https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/userinfo.email",
      ),
    ).toEqual(["calendar"]);
  });

  it("reads the email claim from an ID token", () => {
    expect(emailFromIdToken(`h.${encode(JSON.stringify({ email: "me@example.com" }))}.s`)).toBe(
      "me@example.com",
    );
    expect(emailFromIdToken("garbage")).toBeNull();
  });
});

describe("project access", () => {
  it("limits each project to what its account granted and drops empty entries", () => {
    const granted = {
      ...EMPTY_GOOGLE_ACCOUNT_STATE,
      accounts: [
        {
          id: PRIMARY_ACCOUNT_ID,
          email: "me@example.com",
          services: ["gmail" as const, "calendar" as const],
        },
        { id: "0123456789ab", email: "work@example.com", services: ["drive" as const] },
      ],
    };
    const withAccess = withProjectAccess(granted, "p1", PRIMARY_ACCOUNT_ID, ["drive", "gmail"]);
    expect(withAccess.projects).toEqual([
      { projectId: "p1", account: PRIMARY_ACCOUNT_ID, services: ["gmail", "drive"] },
    ]);
    expect(projectServices(withAccess, "p1", PRIMARY_ACCOUNT_ID)).toEqual(["gmail"]);
    expect(projectServices(withAccess, "p1", "0123456789ab")).toEqual([]);
    expect(projectServices(withAccess, "p2", PRIMARY_ACCOUNT_ID)).toEqual([]);
    const both = withProjectAccess(withAccess, "p1", "0123456789ab", ["drive"]);
    expect(projectServices(both, "p1", "0123456789ab")).toEqual(["drive"]);
    expect(withProjectAccess(both, "p1", PRIMARY_ACCOUNT_ID, []).projects).toEqual([
      { projectId: "p1", account: "0123456789ab", services: ["drive"] },
    ]);
  });

  it("migrates one saved account to the primary account with every switch", () => {
    const v1 = JSON.stringify({
      version: 1,
      email: "me@example.com",
      clientId: "client-1",
      services: ["gmail", "calendar"],
      projects: [{ projectId: "p1", services: ["gmail"] }],
      briefingSetUp: ["p1"],
    });
    expect(readGoogleAccountState(v1, true)).toEqual({
      version: 2,
      accounts: [
        {
          id: PRIMARY_ACCOUNT_ID,
          email: "me@example.com",
          clientId: "client-1",
          services: ["gmail", "calendar"],
          briefingSetUp: ["p1"],
        },
      ],
      projects: [{ projectId: "p1", account: PRIMARY_ACCOUNT_ID, services: ["gmail"] }],
    });
    // Nothing saved: nothing to migrate. A token Google gave no address for is kept.
    expect(readGoogleAccountState(null, false)).toEqual(EMPTY_GOOGLE_ACCOUNT_STATE);
    expect(readGoogleAccountState(null, true).accounts.map((account) => account.id)).toEqual([
      PRIMARY_ACCOUNT_ID,
    ]);
    expect(readGoogleAccountState("not json", false)).toEqual(EMPTY_GOOGLE_ACCOUNT_STATE);
    // Saved again, the new version reads back as it was.
    const v2 = readGoogleAccountState(v1, true);
    expect(readGoogleAccountState(JSON.stringify(v2), true)).toEqual(v2);
  });

  it("finds accounts by address, id or label, and picks the project's default", () => {
    const state = {
      ...EMPTY_GOOGLE_ACCOUNT_STATE,
      accounts: [
        { id: PRIMARY_ACCOUNT_ID, email: "Me@Example.com", services: [] },
        { id: "0123456789ab", email: "work@example.com", label: "Work", services: [] },
      ],
    };
    expect(matchAccount(state.accounts, "me@example.com")?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(matchAccount(state.accounts, " work ")?.id).toBe("0123456789ab");
    expect(matchAccount(state.accounts, "0123456789ab")?.id).toBe("0123456789ab");
    expect(matchAccount(state.accounts, "nobody")).toBeUndefined();
    expect(projectDefaultAccount(state, "p1", () => true)?.id).toBe(PRIMARY_ACCOUNT_ID);
    const chosen = withProjectDefault(state, "p1", "0123456789ab");
    expect(projectDefaultAccount(chosen, "p1", () => true)?.id).toBe("0123456789ab");
    // A default the project can no longer read gives way to one it can.
    expect(projectDefaultAccount(chosen, "p1", (id) => id === PRIMARY_ACCOUNT_ID)?.id).toBe(
      PRIMARY_ACCOUNT_ID,
    );
    expect(accountForSignIn(state, "ME@example.com", new Set())?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(accountForSignIn(state, "new@example.com", new Set())).toBeUndefined();
    expect(withoutAccount(chosen, "0123456789ab")).toEqual({
      ...EMPTY_GOOGLE_ACCOUNT_STATE,
      accounts: [state.accounts[0]],
      defaults: [],
    });
  });

  it("never hands an unnamed sign-in another account's switches once several are saved", () => {
    const unnamed = {
      id: PRIMARY_ACCOUNT_ID,
      email: null,
      label: null,
      clientId: "c",
      services: ["gmail" as const],
      briefingSetUp: [],
    };
    const work = { ...unnamed, id: "0123456789ab", email: "work@example.com" };
    const one = { ...EMPTY_GOOGLE_ACCOUNT_STATE, accounts: [unnamed] };
    const two = { ...EMPTY_GOOGLE_ACCOUNT_STATE, accounts: [unnamed, work] };
    // One saved account behaves as before: the next sign-in takes it over.
    expect(accountForSignIn(one, "me@example.com", new Set())?.id).toBe(PRIMARY_ACCOUNT_ID);
    expect(accountForSignIn(two, null, new Set(["0123456789ab"]))).toBeUndefined();
    expect(accountForSignIn(two, "me@example.com", new Set())).toBeUndefined();
    // Reconnect names the account, so it is reused whatever Google returns for the address.
    expect(accountForSignIn(two, null, new Set(), PRIMARY_ACCOUNT_ID)?.id).toBe(PRIMARY_ACCOUNT_ID);
    // Picking another address at Google's chooser is that address, not the one Reconnect named.
    expect(accountForSignIn(two, "other@example.com", new Set(), "0123456789ab")).toBeUndefined();
  });

  it("keeps primary ids bare and carries every other account in the id", () => {
    expect(qualifiedId(PRIMARY_ACCOUNT_ID, "m1")).toBe("m1");
    expect(qualifiedId("0123456789ab", "m1")).toBe("0123456789ab:m1");
    expect(splitQualifiedId("m1")).toEqual({ account: PRIMARY_ACCOUNT_ID, id: "m1" });
    expect(splitQualifiedId("0123456789ab:r-42")).toEqual({ account: "0123456789ab", id: "r-42" });
  });
});

describe("shapes for agents", () => {
  it("prefers the plain-text body and lists attachments", () => {
    const message = readGmailMessage({
      id: "m1",
      labelIds: ["UNREAD", "INBOX"],
      snippet: "Lunch &amp; plans",
      payload: {
        mimeType: "multipart/mixed",
        headers: [
          { name: "From", value: "Alice <alice@example.com>" },
          { name: "Subject", value: "Lunch" },
        ],
        parts: [
          {
            mimeType: "multipart/alternative",
            parts: [
              { mimeType: "text/plain", body: { data: encode("See you at noon.") } },
              { mimeType: "text/html", body: { data: encode("<p>See you</p>") } },
            ],
          },
          { mimeType: "application/pdf", filename: "menu.pdf", body: { size: 1200 } },
        ],
      },
    });
    expect(message).toMatchObject({
      from: "Alice <alice@example.com>",
      subject: "Lunch",
      snippet: "Lunch & plans",
      unread: true,
      body: "See you at noon.",
      attachments: [{ filename: "menu.pdf", mimeType: "application/pdf", size: 1200 }],
    });
  });

  it("turns an HTML-only body into text", () => {
    const message = readGmailMessage({
      id: "m2",
      payload: {
        mimeType: "text/html",
        body: { data: encode("<style>p{}</style><p>Hello</p><p>World &amp; more</p>") },
      },
    });
    expect(message.body).toBe("Hello\nWorld & more");
  });

  it("marks all-day events and the person's response", () => {
    expect(
      summarizeCalendarEvent({
        id: "e1",
        summary: "Holiday",
        start: { date: "2026-10-12" },
        end: { date: "2026-10-13" },
        attendees: [{ email: "me@example.com", self: true, responseStatus: "accepted" }],
      }),
    ).toMatchObject({
      title: "Holiday",
      allDay: true,
      start: "2026-10-12",
      myResponse: "accepted",
    });
  });

  it("escapes text in Drive queries", () => {
    expect(driveQuery({ text: "Bob's plan" })).toBe(
      "trashed = false and fullText contains 'Bob\\'s plan'",
    );
    expect(driveQuery({ modifiedAfter: "2026-10-09T00:00:00.000Z" })).toBe(
      "trashed = false and modifiedTime > '2026-10-09T00:00:00.000Z'",
    );
  });
});

describe("reply drafts", () => {
  const decode = (raw: string) => Buffer.from(raw, "base64url").toString("utf8");
  const message = (headers: Record<string, string>) => ({
    id: "m1",
    threadId: "t1",
    payload: { headers: Object.entries(headers).map(([name, value]) => ({ name, value })) },
  });

  it("answers Reply-To, threads under the original and keeps one Re:", () => {
    const draft = buildGmailReplyDraft({
      message: message({
        From: "Ann <ann@example.com>",
        "Reply-To": "team@example.com",
        Subject: "RE: Plans",
        "Message-ID": "<m1@x>",
        References: "<m0@x>",
      }),
      body: "Sounds good.",
      selfEmail: "me@example.com",
    })!;
    expect(draft.to).toBe("team@example.com");
    expect(draft.subject).toBe("RE: Plans");
    const raw = decode(draft.raw);
    expect(raw).toContain("In-Reply-To: <m1@x>\r\n");
    expect(raw).toContain("References: <m0@x> <m1@x>\r\n");
    expect(raw).toContain(Buffer.from("Sounds good.").toString("base64"));
  });

  it("replies to the recipients of the person's own message", () => {
    const draft = buildGmailReplyDraft({
      message: message({ From: "Me <ME@example.com>", To: "bob@example.com", Subject: "Hi" }),
      body: "Following up.",
      selfEmail: "me@example.com",
    })!;
    expect(draft.to).toBe("bob@example.com");
    expect(draft.subject).toBe("Re: Hi");
  });

  it("cannot be made to add headers, and encodes a non-ASCII subject", () => {
    const draft = buildGmailReplyDraft({
      message: message({
        From: "eve@example.com\r\nBcc: everyone@example.com",
        Subject: "Привет\nBcc: x@example.com",
      }),
      body: "Hi",
      selfEmail: null,
    })!;
    const raw = decode(draft.raw);
    expect(raw).not.toMatch(/^Bcc:/mu);
    expect(raw).toContain("Subject: =?UTF-8?B?");
  });

  it("refuses a message that names nobody to reply to", () => {
    expect(buildGmailReplyDraft({ message: message({}), body: "Hi", selfEmail: null })).toBeNull();
  });
});

describe("shared client scopes", () => {
  const shared =
    "openid https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send";
  it("reads services and the scope set from what Google granted", () => {
    expect(servicesFromScope(shared)).toEqual(["calendar", "drive", "gmailDrafts"]);
    expect(scopeSetFromScope(shared)).toBe("shared");
    expect(
      scopeSetFromScope(
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly",
      ),
    ).toBe("full");
    // Only calendar granted: nothing narrow, so the full set's meaning holds.
    expect(scopeSetFromScope("https://www.googleapis.com/auth/calendar.readonly")).toBe("full");
  });

  it("keeps send without read only on the shared scopes", () => {
    const state = {
      ...EMPTY_GOOGLE_ACCOUNT_STATE,
      accounts: [
        {
          id: PRIMARY_ACCOUNT_ID,
          email: "me@example.com",
          services: ["calendar", "gmailDrafts"] as const,
          scopeSet: "shared" as const,
        },
      ],
    };
    const next = withProjectAccess(state, "p1", PRIMARY_ACCOUNT_ID, ["gmailDrafts"]);
    expect(projectServices(next, "p1", PRIMARY_ACCOUNT_ID)).toEqual(["gmailDrafts"]);
    const full = withProjectAccess(
      { ...state, accounts: [{ ...state.accounts[0]!, scopeSet: "full" as const }] },
      "p1",
      PRIMARY_ACCOUNT_ID,
      ["gmailDrafts"],
    );
    expect(full.projects).toEqual([]);
  });

  it("asks for the shared scopes and skips mail reading", () => {
    const url = new URL(
      buildAuthorizationUrl({
        authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
        clientId: "1-abcdefgh.apps.googleusercontent.com",
        redirectUri: "http://127.0.0.1:1/cb",
        services: ["gmail", "drive", "gmailDrafts"],
        state: "s",
        codeChallenge: "c",
        scopeSet: "shared",
      }),
    );
    expect(url.searchParams.get("scope")).toBe(
      "openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/gmail.send",
    );
  });
});

describe("messages drafted in SpecWithCode", () => {
  it("accepts bare addresses only", () => {
    expect(parseRecipientList("a@example.com, b@example.org")).toEqual([
      "a@example.com",
      "b@example.org",
    ]);
    expect(parseRecipientList("")).toEqual([]);
    expect(parseRecipientList("Ann <a@example.com>")).toBeNull();
    expect(parseRecipientList("a@example.com\r\nBcc: x@example.com")).toBeNull();
  });

  it("builds a plain-text message with no header injection", () => {
    const message = buildGmailMessage({
      to: ["a@example.com"],
      cc: ["c@example.com"],
      subject: "Hi\r\nBcc: evil@example.com",
      body: "Line one\nLine two",
    });
    const mime = Buffer.from(message.raw, "base64url").toString("utf8");
    const headers = mime.slice(0, mime.indexOf("\r\n\r\n")).split("\r\n");
    expect(headers).toEqual([
      "To: a@example.com",
      "Cc: c@example.com",
      "Subject: Hi Bcc: evil@example.com",
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
    ]);
  });
});

describe("Drive picker", () => {
  it("takes the project number from the client id", () => {
    expect(projectNumberOfClient("729056206-abc.apps.googleusercontent.com")).toBe("729056206");
    expect(projectNumberOfClient("nope")).toBeNull();
  });

  it("escapes everything it embeds", () => {
    const page = drivePickerPage({
      accessToken: "</script><script>alert(1)</script>",
      apiKey: "AIza",
      appId: "1",
      email: "<b>me</b>@example.com",
    });
    expect(page).not.toContain("</script><script>alert");
    expect(page).toContain("&lt;b&gt;me&lt;/b&gt;@example.com");
  });
});
