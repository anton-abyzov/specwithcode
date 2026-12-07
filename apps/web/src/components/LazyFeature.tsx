import { XIcon } from "lucide-react";
import {
  Component,
  type ComponentType,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

import { useTx } from "../i18n";
import { cn } from "../lib/utils";
import { Alert, AlertAction, AlertDescription } from "./ui/alert";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

/** A feature whose code loads on first use, and loads again on Retry. */
export interface LazyFeature<P extends object> {
  (props: P): ReactNode;
  /** Forget a failed load, so the next render imports the code again. */
  retry(): void;
}

/**
 * Wraps a split chunk as a component. Unlike a bare `React.lazy`, a failed
 * import is not kept: `retry()` makes the next render call `load` again.
 */
export function lazyFeature<P extends object>(
  load: () => Promise<ComponentType<P>>,
): LazyFeature<P> {
  const listeners = new Set<() => void>();
  const make = () => lazy(() => load().then((loaded) => ({ default: loaded })));
  let current = make();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const read = () => current;
  const Feature = (props: P) => {
    const Loaded = useSyncExternalStore(subscribe, read, read) as ComponentType<P>;
    return <Loaded {...props} />;
  };
  Feature.retry = () => {
    current = make();
    for (const listener of listeners) listener();
  };
  return Feature;
}

/** How long a load may take before the slot shows that it is loading. */
export const FEATURE_LOADING_DELAY_MS = 300;

type Placement = "overlay" | "inline";

function FeatureNotice(props: { readonly placement: Placement; readonly children: ReactNode }) {
  return props.placement === "overlay" ? (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="pointer-events-auto w-full max-w-sm">{props.children}</div>
    </div>
  ) : (
    <div className="flex flex-1 items-center justify-center p-4">
      <div className="w-full max-w-sm">{props.children}</div>
    </div>
  );
}

/** Nothing for a moment, then a spinner, so a quick load never flashes. */
export function FeatureLoading(props: { readonly placement: Placement }) {
  const tx = useTx();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), FEATURE_LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <FeatureNotice placement={props.placement}>
      <div
        className={cn(
          "flex items-center justify-center gap-2 text-muted-foreground text-sm",
          props.placement === "overlay" &&
            "rounded-lg border bg-popover px-4 py-3 shadow-popup dark:shadow-popup-dark",
        )}
        data-testid="feature-loading"
      >
        <Spinner size="md" />
        <span>{tx("Loading…")}</span>
      </div>
    </FeatureNotice>
  );
}

function FeatureLoadError(props: {
  readonly placement: Placement;
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}) {
  const tx = useTx();
  return (
    <FeatureNotice placement={props.placement}>
      <Alert
        className={cn(props.placement === "overlay" && "bg-popover shadow-popup")}
        data-testid="feature-load-error"
        variant="error"
      >
        <AlertDescription>
          <span>{tx("This part of the app could not load. Check your connection.")}</span>
          <Button className="mt-2 w-fit" onClick={props.onRetry} size="xs" variant="outline">
            {tx("Try again")}
          </Button>
        </AlertDescription>
        <AlertAction>
          <Button
            aria-label={tx("Dismiss")}
            onClick={props.onDismiss}
            size="icon-xs"
            variant="ghost-muted"
          >
            <XIcon />
          </Button>
        </AlertAction>
      </Alert>
    </FeatureNotice>
  );
}

interface FeatureSlotProps {
  /** The lazy feature rendered inside, so Retry can import it again. */
  readonly feature: { retry(): void };
  readonly children: ReactNode;
  /** Over the page (a dialog, sheet or viewer) or in place inside its parent. */
  readonly placement: Placement;
  /** Closes what asked for the feature; without it the notice only hides. */
  readonly onDismiss?: () => void;
  /**
   * A load nobody asked for yet (an idle preload): it shows no spinner and a
   * failure shows nothing. Turning this off after a failure loads again.
   */
  readonly quiet?: boolean;
  /** Shown while the code downloads, instead of the delayed spinner. */
  readonly loading?: ReactNode;
}

interface FeatureSlotState {
  readonly failed: boolean;
  readonly dismissed: boolean;
}

/**
 * Where a lazy feature appears. A chunk that fails to load stays inside this
 * slot: the rest of the app keeps working, and the person can retry or dismiss.
 */
export class FeatureSlot extends Component<FeatureSlotProps, FeatureSlotState> {
  override state: FeatureSlotState = { failed: false, dismissed: false };

  static getDerivedStateFromError(): Partial<FeatureSlotState> {
    return { failed: true, dismissed: false };
  }

  override componentDidUpdate(previous: FeatureSlotProps) {
    // Asked for after a quiet failure: load again rather than show the old error.
    if (previous.quiet && !this.props.quiet && (this.state.failed || this.state.dismissed)) {
      this.retry();
    }
  }

  private retry = () => {
    this.props.feature.retry();
    this.setState({ failed: false, dismissed: false });
  };

  private dismiss = () => {
    this.setState({ dismissed: true });
    this.props.onDismiss?.();
  };

  override render() {
    const { quiet, placement } = this.props;
    if (this.state.failed) {
      if (quiet || this.state.dismissed) return null;
      return (
        <FeatureLoadError placement={placement} onRetry={this.retry} onDismiss={this.dismiss} />
      );
    }
    const fallback = quiet
      ? null
      : (this.props.loading ?? <FeatureLoading placement={placement} />);
    return <Suspense fallback={fallback}>{this.props.children}</Suspense>;
  }
}
