import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import { PROVIDER_SIGN_IN_EXPIRED_FAILURE_CODE } from "@specweave-studio/shared/orchestrationV2ThreadError";

import {
  dismissThreadErrorBannerForSession,
  getThreadErrorBannerKey,
  isThreadErrorBannerDismissedForSession,
  shouldShowThreadErrorBanner,
  ThreadErrorBanner,
} from "./ThreadErrorBanner";

describe("ThreadErrorBanner", () => {
  const contextError = JSON.stringify({
    error: {
      message: JSON.stringify({
        error: {
          code: 400,
          message: "The input token count exceeds the maximum number of tokens allowed 1048576.",
        },
      }),
    },
  });

  it("cleans persisted JSON even when the error class is unknown", () => {
    const markup = renderToStaticMarkup(<ThreadErrorBanner error={contextError} />);
    expect(markup).toContain("Context limit reached");
    expect(markup).toContain("The input token count exceeds");
    expect(markup).not.toContain("&quot;message&quot;");
    expect(markup).toContain('data-variant="warning"');
  });

  it("offers only supported recovery and explains disabled compaction", () => {
    const onNewThread = () => {};
    const unsupported = renderToStaticMarkup(
      <ThreadErrorBanner error={contextError} contextLimitRecovery={{ onNewThread }} />,
    );
    expect(unsupported).toContain("New thread");
    expect(unsupported).not.toContain("Compact context");
    const disabled = renderToStaticMarkup(
      <ThreadErrorBanner
        error={contextError}
        contextLimitRecovery={{
          onNewThread,
          onCompactContext: () => {},
          compactDisabledReason: "Wait for the pending approval.",
        }}
      />,
    );
    expect(disabled).toContain("Compact context");
    expect(disabled).toContain('disabled=""');
    expect(disabled).toContain("Wait for the pending approval.");
  });

  it("leads an expired sign-in with Sign in again and names the provider and machine", () => {
    const markup = renderToStaticMarkup(
      <ThreadErrorBanner
        error="Codex's sign-in expired. SpecWithCode restarts Codex with a renewed sign-in for the next message, so press Continue once."
        errorClass="provider_error"
        errorCode={PROVIDER_SIGN_IN_EXPIRED_FAILURE_CODE}
        onContinue={() => {}}
        onSwitchModel={() => {}}
        signInRecovery={{ provider: "Codex", machine: "M5", onSignIn: () => {} }}
      />,
    );
    expect(markup).toContain("Codex sign-in expired on M5");
    const signIn = markup.indexOf("Sign in again");
    expect(signIn).toBeGreaterThan(-1);
    expect(signIn).toBeLessThan(markup.indexOf(">Continue<"));
    expect(signIn).toBeLessThan(markup.indexOf("Switch model"));
  });

  it("titles an expired sign-in without a machine name", () => {
    const markup = renderToStaticMarkup(
      <ThreadErrorBanner
        error="Codex's sign-in expired."
        errorCode={PROVIDER_SIGN_IN_EXPIRED_FAILURE_CODE}
        signInRecovery={{ provider: "Codex", machine: null, onSignIn: () => {} }}
      />,
    );
    expect(markup).toContain("Codex sign-in expired");
    expect(markup).not.toContain(" on ");
  });

  it("keeps quota errors out of context recovery", () => {
    const quotaFailure = {
      // oxlint-disable-next-line shadcn/no-unknown-classes -- This is a provider failure enum, not a CSS class.
      class: "usage_limit",
      message: "Tokens per minute rate limit reached.",
    } as const;
    const markup = renderToStaticMarkup(
      <ThreadErrorBanner
        error={JSON.stringify({ error: { message: quotaFailure.message } })}
        errorClass={quotaFailure.class}
        contextLimitRecovery={{ onNewThread: () => {}, onCompactContext: () => {} }}
      />,
    );
    expect(markup).toContain("Usage limit reached");
    expect(markup).toContain("Tokens per minute rate limit reached.");
    expect(markup).not.toContain("New thread");
    expect(markup).not.toContain("Compact context");
  });

  it("reappears when a new error arrives on the same thread", () => {
    dismissThreadErrorBannerForSession(getThreadErrorBannerKey("env:thread-b", "Turn failed"));
    const newErrorKey = getThreadErrorBannerKey("env:thread-b", "Provider crashed");

    expect(isThreadErrorBannerDismissedForSession(newErrorKey)).toBe(false);
    expect(
      shouldShowThreadErrorBanner(
        "env:thread-b",
        "Provider crashed",
        isThreadErrorBannerDismissedForSession(newErrorKey),
      ),
    ).toBe(true);
  });

  it("scopes dismissals to the thread that dismissed them", () => {
    dismissThreadErrorBannerForSession(getThreadErrorBannerKey("env:thread-c", "Aborted"));
    const otherThreadKey = getThreadErrorBannerKey("env:other-thread", "Aborted");

    expect(isThreadErrorBannerDismissedForSession(otherThreadKey)).toBe(false);
    expect(
      shouldShowThreadErrorBanner(
        "env:other-thread",
        "Aborted",
        isThreadErrorBannerDismissedForSession(otherThreadKey),
      ),
    ).toBe(true);
  });

  it("keeps a dismissal across visiting threads with no error", () => {
    const bannerKey = getThreadErrorBannerKey("env:thread-d", "Aborted");
    dismissThreadErrorBannerForSession(bannerKey);

    expect(shouldShowThreadErrorBanner("env:thread-d", null, false)).toBe(false);
    expect(isThreadErrorBannerDismissedForSession(bannerKey)).toBe(true);
    expect(
      shouldShowThreadErrorBanner(
        "env:thread-d",
        "Aborted",
        isThreadErrorBannerDismissedForSession(bannerKey),
      ),
    ).toBe(false);
  });


  it("offers Continue for a failed turn the server can continue, beside dismiss", () => {
    const markup = renderToStaticMarkup(
      <ThreadErrorBanner
        error="The provider could not start this turn. Retry the turn; if it keeps failing, check the provider setup and server logs."
        errorClass="provider_error"
        onContinue={() => {}}
        onDismiss={() => {}}
      />,
    );
    expect(markup).toContain(">Continue</button>");
    expect(markup).toContain('aria-label="Dismiss error"');
    const busy = renderToStaticMarkup(
      <ThreadErrorBanner
        error="SpecWithCode could not save this turn because the disk is full or the database could not be opened. Free disk space, then press Continue."
        errorClass="unknown"
        onContinue={() => {}}
        continueBusy
      />,
    );
    expect(busy).toMatch(/<button[^>]*disabled=""[^>]*>Continue<\/button>/u);
  });

  it("offers no Continue without a resumable run or for limits", () => {
    expect(
      renderToStaticMarkup(
        <ThreadErrorBanner error="Provider failed." errorClass="provider_error" />,
      ),
    ).not.toContain(">Continue</button>");
    expect(
      renderToStaticMarkup(
        <ThreadErrorBanner error="Limit reached." errorClass="usage_limit" onContinue={() => {}} />,
      ),
    ).not.toContain(">Continue</button>");
  });

  it("offers Switch model for a sign-in failure but not for a usage limit", () => {
    const signIn = renderToStaticMarkup(
      <ThreadErrorBanner
        error="Your access token could not be refreshed because you have since logged out or signed in to another account. Please sign in again."
        errorClass="permission_error"
        onSwitchModel={() => {}}
      />,
    );
    expect(signIn).toContain(">Switch model</button>");
    expect(signIn).not.toContain(">Continue</button>");
    expect(
      renderToStaticMarkup(
        <ThreadErrorBanner
          error="Limit reached."
          errorClass="usage_limit"
          onSwitchModel={() => {}}
        />,
      ),
    ).not.toContain("Switch model");
  });

  describe("a start that background work refused", () => {
    const error =
      'Claude is still running subagent "Build redesigned Machines join card", and this folder or permission change would end that work. Stop the background work to continue now, or wait until it finishes and press Continue.';

    it("offers one action while the work runs: stop it and continue", () => {
      const markup = renderToStaticMarkup(
        <ThreadErrorBanner
          error={error}
          errorClass="provider_error"
          errorCode="background_work_blocks_change"
          onContinue={() => {}}
          onSwitchModel={() => {}}
          backgroundWorkBlockRecovery={{ onStopAndContinue: () => {}, busy: false }}
        />,
      );
      expect(markup).toContain("Background work is still running");
      expect(markup).not.toContain("Provider error");
      expect(markup).toContain("Build redesigned Machines join card");
      expect(markup).toContain("Stop background work and continue</button>");
      expect(markup).not.toContain(">Continue</button>");
      expect(markup).not.toContain("Switch model");
    });

    it("offers Continue, never another model, once the work has ended", () => {
      const markup = renderToStaticMarkup(
        <ThreadErrorBanner
          error={error}
          errorClass="provider_error"
          errorCode="background_work_blocks_change"
          onContinue={() => {}}
          onSwitchModel={() => {}}
        />,
      );
      expect(markup).toContain("Background work is still running");
      expect(markup).toContain(">Continue</button>");
      expect(markup).not.toContain("Stop background work");
      expect(markup).not.toContain("Switch model");
    });
  });

  describe("a missing thread folder", () => {
    const error =
      "This thread's workspace folder no longer exists or is not a directory: /w/studio/fix-design. Restore the folder at this path before retrying; switching models will fail the same way.";
    const outcome = async () => ({ ok: true, message: null });
    const recovery = (code: string) => ({
      threadId: "thread-1041",
      failureItemId: "item:1",
      code,
      branch: "fix/design",
      projectFolder: "/repos/specweave",
      onRecreate: outcome,
      onUseProjectFolder: outcome,
      onResolve: outcome,
    });

    it("offers recreate, the project folder and resolve, never another model", () => {
      const markup = renderToStaticMarkup(
        <ThreadErrorBanner
          error={error}
          errorClass="validation_error"
          onContinue={() => {}}
          onSwitchModel={() => {}}
          workspaceMissingRecovery={recovery("workspace_missing")}
        />,
      );
      expect(markup).toContain("Thread folder is missing");
      expect(markup).not.toContain("Provider error");
      expect(markup).toContain(">Recreate folder from fix/design</button>");
      expect(markup).toContain(">Use the project folder</button>");
      expect(markup).toContain("specweave (/repos/specweave)");
      expect(markup).toContain(">Resolve thread</button>");
      expect(markup).not.toContain("Switch model");
      expect(markup).not.toContain(">Continue</button>");
    });

    it("offers no recreate once the branch is gone too", () => {
      const markup = renderToStaticMarkup(
        <ThreadErrorBanner
          error={error}
          errorClass="validation_error"
          onSwitchModel={() => {}}
          workspaceMissingRecovery={recovery("workspace_branch_missing")}
        />,
      );
      expect(markup).toContain("Thread folder is missing");
      expect(markup).not.toContain("Recreate folder");
      expect(markup).toContain(">Use the project folder</button>");
      expect(markup).toContain(">Resolve thread</button>");
      expect(markup).not.toContain("Switch model");
    });

    it("names the folder and offers no other model to a viewer without actions", () => {
      const markup = renderToStaticMarkup(
        <ThreadErrorBanner
          error={error}
          errorClass="validation_error"
          errorCode="workspace_missing"
          onSwitchModel={() => {}}
        />,
      );
      expect(markup).toContain("Thread folder is missing");
      expect(markup).not.toContain("Provider error");
      expect(markup).not.toContain("Switch model");
      expect(markup).not.toContain("data-workspace-missing-recovery");
    });

    it("hides recreate without source control access", () => {
      const { onRecreate: _hidden, ...withoutGit } = recovery("workspace_missing");
      const markup = renderToStaticMarkup(
        <ThreadErrorBanner
          error={error}
          errorClass="validation_error"
          workspaceMissingRecovery={withoutGit}
        />,
      );
      expect(markup).not.toContain("Recreate folder");
      expect(markup).toContain(">Use the project folder</button>");
    });
  });
});

describe("ThreadErrorBanner machine (1427 AC-07)", () => {
  it("names another machine on Sign in again and Continue, in its colour", () => {
    const markup = renderToStaticMarkup(
      <ThreadErrorBanner
        error="Codex's sign-in expired."
        errorClass="provider_error"
        errorCode={PROVIDER_SIGN_IN_EXPIRED_FAILURE_CODE}
        onContinue={() => {}}
        signInRecovery={{ provider: "Codex", machine: "M5", onSignIn: () => {} }}
        machine={{ name: "M5", color: "teal" } as const}
      />,
    );
    expect(markup).toContain("Sign in again on <span");
    expect(markup).toContain("Continue on <span");
    expect(markup).toMatch(/data-machine-color="teal"[^>]*>M5</);
  });

  it("keeps the bare buttons on the window's own machine", () => {
    const markup = renderToStaticMarkup(
      <ThreadErrorBanner
        error="Codex's sign-in expired."
        errorClass="provider_error"
        errorCode={PROVIDER_SIGN_IN_EXPIRED_FAILURE_CODE}
        onContinue={() => {}}
        signInRecovery={{ provider: "Codex", machine: "M4", onSignIn: () => {} }}
        machine={null}
      />,
    );
    expect(markup).toContain(">Sign in again<");
    expect(markup).toContain(">Continue<");
    expect(markup).not.toContain("data-action-machine");
  });
});
