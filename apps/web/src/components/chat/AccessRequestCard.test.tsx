import type { AccessRequestItem } from "@specweave-studio/client-runtime/access-request";
import { ProviderDriverKind, ThreadId, TurnItemId } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { AccessRequestCardView, AccessRequestPrompt, accessAgentLabel } from "./AccessRequestCard";

const at = DateTime.makeUnsafe("2026-11-04T15:20:00.000Z");
const item = (
  fields: Partial<Pick<AccessRequestItem, "accessStatus" | "accessScope">> = {},
): AccessRequestItem =>
  ({
    id: TurnItemId.make("turn-item:access-request:thread:1"),
    threadId: ThreadId.make("thread-1"),
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status: "waiting",
    title: null,
    startedAt: at,
    completedAt: null,
    updatedAt: at,
    type: "access_request",
    accessTitle: "Use Notes and Control iPhone Duo",
    reason: "To copy the release notes onto the phone.",
    subjects: [
      {
        kind: "app",
        key: "app:notes",
        label: "Notes",
        detail: "See and control its windows",
        icon: { mimeType: "image/png", data: "iVBORw0KGgo=" },
      },
      {
        kind: "device",
        key: "device:iphone-duo",
        label: "iPhone Duo",
        detail: "See its screen, tap and type",
        hostLabel: "M1",
        platform: "ios",
      },
    ],
    accessStatus: "pending",
    ...fields,
  }) as AccessRequestItem;

const noAnswer = async () => null;

describe("AccessRequestPrompt", () => {
  it("a sign-in card offers Not now and Sign in on the machine, and no lasting grant (1488)", () => {
    const signIn = {
      ...item(),
      accessTitle: "Sign-in needed on m1: app.squareup.com",
      reason: "The dues sync needs Square to export today's payments.",
      subjects: [
        {
          kind: "sign-in" as const,
          key: "sign-in:sign-in-abc",
          label: "app.squareup.com",
          detail: "You type the password and any code yourself.",
          hostLabel: "m1",
        },
      ],
    } as AccessRequestItem;
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt
        item={signIn}
        agentLabel="Claude"
        onAnswer={noAnswer}
        onSignIn={() => {}}
      />,
    );
    expect(markup).toContain("Claude needs you to sign in to app.squareup.com");
    expect(markup).toContain('data-access-decision="sign-in"');
    expect(markup).toContain("Sign in on m1");
    expect(markup).toContain("Not now");
    expect(markup).toContain("You only");
    expect(markup).toContain("The agent cannot see the tab");
    expect(markup).not.toContain("Always allow");
    expect(markup).not.toContain("Allow for this session");
  });

  it("a Full Disk Access card offers only Not now and Open System Settings, with the risk", () => {
    const permission = {
      ...item(),
      accessTitle: "Use Full Disk Access",
      subjects: [
        {
          kind: "permission" as const,
          key: "permission:full-disk-access",
          label: "Full Disk Access",
          detail: "Read Mail, Messages. Add /opt/node/bin/node in System Settings.",
        },
      ],
    } as AccessRequestItem;
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt
        item={permission}
        agentLabel="Claude"
        onAnswer={noAnswer}
        onOpenSystemSettings={async () => {}}
      />,
    );
    expect(markup).toContain("Claude needs Full Disk Access");
    expect(markup).toContain(
      "Every agent on this machine, in every project and with every provider",
    );
    expect(markup).toContain('data-access-decision="open-system-settings"');
    expect(markup).toContain("Not now");
    expect(markup).toContain("Whole machine");
    expect(markup).not.toContain("Allow for this session");
    expect(markup).not.toContain("Always allow on this machine");
  });

  it("names the agent, the reason, each subject with its tag, the note and the answers", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt item={item()} agentLabel="Claude" onAnswer={noAnswer} />,
    );

    expect(markup).toMatch(/data-access-decision="deny"[^>]*>Deny</);
    expect(markup).toMatch(/data-access-scope="thread"[^>]*>Allow for this session</);
    expect(markup).toMatch(/data-access-scope="machine"[^>]*>Always allow on this machine</);
    expect(markup).not.toContain('type="submit"');
  });
});

describe("AccessRequestPrompt app bundle id (1973)", () => {
  it("shows the bundle id an app grant is kept under, visible without hovering", () => {
    const vscode = {
      ...item(),
      accessTitle: "Use Code",
      subjects: [
        {
          kind: "app" as const,
          key: "app-bundle:com.evil",
          label: "Code",
          detail: "See and control its windows (com.evil)",
        },
      ],
    } as AccessRequestItem;
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt item={vscode} agentLabel="Claude" onAnswer={noAnswer} />,
    );
    expect(markup).toMatch(/data-access-subject-bundle-id="true"[^>]*>com\.evil</);
  });

  it("shows no bundle id line for an app subject keyed some other way", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt item={item()} agentLabel="Claude" onAnswer={noAnswer} />,
    );
    expect(markup).not.toContain("data-access-subject-bundle-id");
  });
});

describe("AccessRequestPrompt details", () => {
  it("turns every answer off for a viewer who cannot operate the thread", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt item={item()} agentLabel="Claude" onAnswer={noAnswer} disabled />,
    );

    expect(markup.match(/<button[^>]*disabled=""/g)).toHaveLength(3);
  });
});

describe("AccessRequestCardView", () => {
  it("notes a pending request in the timeline without answering there", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestCardView item={item()} visibility="local" agentLabel="Codex" />,
    );

    expect(markup).toContain(
      "Waiting for your answer: Codex wants to use Notes and control iPhone Duo",
    );
    expect(markup).not.toContain("data-access-decision");
  });

  it.each([
    [{ accessStatus: "allowed", accessScope: "thread" }, "Allowed for this session"],
    [{ accessStatus: "allowed", accessScope: "machine" }, "Allowed on this machine"],
    [{ accessStatus: "denied" }, "Denied"],
    [{ accessStatus: "cancelled" }, "Request ended"],
  ] as const)("collapses an answered card to one line (%o)", (fields, label) => {
    const markup = renderToStaticMarkup(
      <AccessRequestCardView item={item(fields)} visibility="local" />,
    );

    expect(markup).toContain(`${label}: Use Notes and Control iPhone Duo`);
    expect(markup).not.toContain("data-access-decision");
  });
  it("only waits on a request inherited from another thread", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestCardView item={item()} visibility="inherited" />,
    );

    expect(markup).toContain("Waiting for an answer in the original thread");
    expect(markup).not.toContain("data-access-decision");
  });
});

describe("accessAgentLabel", () => {
  it("uses the provider brand, an ACP agent's own name, or nothing", () => {
    expect(
      accessAgentLabel({
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Claude Max",
      }),
    ).toBe("Claude");
    expect(
      accessAgentLabel({ driver: ProviderDriverKind.make("codex"), displayName: "Codex" }),
    ).toBe("Codex");
    expect(
      accessAgentLabel({ driver: ProviderDriverKind.make("acpRegistry"), displayName: "Copilot" }),
    ).toBe("Copilot");
    expect(accessAgentLabel(null)).toBe(null);
  });
});

describe("AccessRequestPrompt machine (1427 AC-07)", () => {
  const onM5 = (): AccessRequestItem => ({
    ...item(),
    subjects: item().subjects.map((subject) =>
      subject.kind === "app" ? { ...subject, hostLabel: "M5" } : subject,
    ),
  });

  it("says Always allow on the other machine, in its colour, and names it in the header", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt
        item={onM5()}
        agentLabel="Claude"
        onAnswer={noAnswer}
        machine={{ name: "M5", color: "teal" } as const}
      />,
    );
    expect(markup).toMatch(
      /data-access-scope="machine"[^>]*>Always allow on <span[^>]*data-machine-color="teal"[^>]*>M5</,
    );
    expect(markup).not.toContain("Always allow on this machine");
    expect(markup).toContain("data-action-machine-tag");
  });

  it("keeps this machine on the window's own and never prints an app's host label", () => {
    const markup = renderToStaticMarkup(
      <AccessRequestPrompt item={onM5()} agentLabel="Claude" onAnswer={noAnswer} machine={null} />,
    );
    expect(markup).toContain("Always allow on this machine");
    expect(markup).not.toContain(" on M5");
    expect(markup).not.toContain("data-action-machine");
  });
});
