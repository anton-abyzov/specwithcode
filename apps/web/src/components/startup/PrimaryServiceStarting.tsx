import { APP_DISPLAY_NAME } from "../../branding";
import { readStartupWait, useStartupWaitIsSlow } from "../../lib/startupRetry";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";

/**
 * What the window shows while its local service does not answer yet, as right
 * after an update or a restart. The window keeps trying by itself; after a
 * long wait it says so and offers a reload and the details.
 */
export function PrimaryServiceStarting({
  details: failureDetails,
  reason: failureReason,
}: {
  readonly details?: string;
  /** Why the last attempt failed, in words, when it is more than "no answer". */
  readonly reason?: string | undefined;
}) {
  const slow = useStartupWaitIsSlow();
  // A retry shows the pending view, which has no error of its own: keep the
  // last one, so the details do not vanish while the next attempt runs.
  const details = failureDetails ?? readStartupWait()?.details;
  // A view with a failure of its own says only what that failure says.
  const reason = failureDetails === undefined ? readStartupWait()?.reason : failureReason;

  return (
    <StandalonePage tone="brand">
      <StandalonePageHeader
        eyebrow={APP_DISPLAY_NAME}
        title="Starting…"
        description="Waiting for the service on this machine. The app opens by itself as soon as it answers."
      />
      <p
        className="mt-5 flex items-center gap-2 text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <Spinner size="md" tone="muted" aria-hidden />
        {slow ? "Still waiting for the service" : "Connecting"}
      </p>

      {slow ? (
        <div className="mt-5 space-y-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {reason ??
              "The service on this machine has not answered for over 2 minutes. After an update it can take several minutes to open a large store."}{" "}
            {APP_DISPLAY_NAME} keeps trying.
          </p>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            Reload app
          </Button>
          {details ? (
            <details className="overflow-hidden rounded-lg border border-border/70 bg-background/55">
              <summary className="cursor-pointer px-3 py-1.5 text-xs font-medium text-muted-foreground">
                Details
              </summary>
              <pre className="max-h-64 overflow-auto border-t border-border/70 bg-background/80 px-3 py-2 text-xs whitespace-pre-wrap text-foreground/85">
                {details}
              </pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </StandalonePage>
  );
}
