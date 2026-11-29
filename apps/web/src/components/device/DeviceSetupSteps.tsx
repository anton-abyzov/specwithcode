/**
 * One platform's line in device setup: "Ready", or the next step with its
 * action, "Check again" and the raw tool output under Details. The action
 * runs on the machine being set up; where that machine cannot open a window,
 * or this sign-in may not start things there, the step says where to do it.
 */
import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  AuthTerminalOperateScope,
  DEVICE_SETUP_TARGET_LINKS,
  type DevicePlatform,
  type DeviceServiceState,
  type EnvironmentId,
} from "@specweave-studio/contracts";
import { Check as CheckGlyph, CircleAlert } from "lucide";
import { useRef, useState } from "react";

import { MorphIcon } from "~/components/MorphIcon";
import { RemoteFolderBrowser } from "~/components/studio/RemoteFolderBrowser";
import { Button } from "~/components/ui/button";
import { useTx } from "~/i18n";
import { cn } from "~/lib/utils";
import { deviceEnvironment } from "~/state/device";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  actionLabel,
  localPlatformSetup,
  type PlatformSetup,
  type SetupAction,
} from "./setupSteps";

/** A long action label wraps inside its row instead of pushing past it. */
const WRAPS = "max-w-full shrink text-left";

export interface DeviceSetupStepsProps {
  readonly environmentId: EnvironmentId;
  readonly state: DeviceServiceState;
  /** The machine being set up, as the app names it. */
  readonly machine: string;
  /** That machine is the one this window runs on. */
  readonly here: boolean;
  readonly disabled?: boolean;
  /** Shows where device hosts are added; absent where there is no such place. */
  readonly onAddHost?: (() => void) | undefined;
}

/** iOS and Android on the machine's own host, each ready or with its next step. */
export function DeviceSetupSteps(props: DeviceSetupStepsProps) {
  const tx = useTx();
  const list = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  // One check at a time: a press, or a saved folder, while one runs joins it.
  const running = useRef<Promise<unknown> | null>(null);
  const check = () => {
    if (running.current) return running.current;
    setChecking(true);
    setCheckFailed(false);
    // A fresh check: `inspectOnly` reads the tools again whatever answer is kept. It starts
    // nothing, so with the hub on a plain list follows: that starts the helpers a newly ready
    // platform needs and finds the devices created since.
    const inspected = props.state.supportsToolInspection
      ? list({ environmentId: props.environmentId, input: { inspectOnly: true } })
      : Promise.resolve(null);
    const run = inspected
      .then((result) => {
        // A check that did not answer says so; the list after it would only hide that.
        if (result !== null && result._tag !== "Success") return result;
        return props.state.hostStatus === "disabled" && props.state.supportsToolInspection
          ? result
          : list({ environmentId: props.environmentId, input: {} });
      })
      .then((result) => setCheckFailed(result !== null && result._tag !== "Success"))
      .finally(() => {
        running.current = null;
        setChecking(false);
      });
    running.current = run;
    return run;
  };
  return (
    <div className="space-y-2" data-testid="device-setup-steps">
      {(["ios", "android"] as const).map((platform) => (
        <PlatformStep
          key={platform}
          {...props}
          platform={platform}
          setup={localPlatformSetup(props.state, platform)}
          checking={checking}
          onCheck={() => void check()}
        />
      ))}
      {checkFailed ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {tx("The check did not finish on {machine}. Try again.", { machine: props.machine })}
        </p>
      ) : null}
      {props.state.androidSdkPending ? (
        <p className="text-xs text-muted-foreground" data-testid="device-sdk-pending">
          {tx("The new SDK folder is used once the open device is closed.")}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {tx("You can use either platform. Fixing a missing platform does not block the other one.")}
      </p>
    </div>
  );
}

function PlatformStep({
  environmentId,
  state,
  machine,
  here,
  disabled = false,
  onAddHost,
  platform,
  setup,
  checking,
  onCheck,
}: DeviceSetupStepsProps & {
  readonly platform: DevicePlatform;
  readonly setup: PlatformSetup;
  readonly checking: boolean;
  readonly onCheck: () => void;
}) {
  const tx = useTx();
  const name = platform === "ios" ? "iOS" : "Android";
  const step = setup.step;
  return (
    <section
      aria-label={name}
      className="rounded-md border border-border/60 px-3 py-2 text-sm"
      data-testid={`device-step-${platform}`}
      data-code={step?.code ?? "ready"}
    >
      <div className="flex gap-2">
        <MorphIcon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            setup.ready ? "text-success-foreground" : "text-muted-foreground",
          )}
          icon={setup.ready ? CheckGlyph : CircleAlert}
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="font-medium">
            {name}
            <span className="font-normal text-muted-foreground">
              {" · "}
              {setup.ready ? tx("Ready") : tx(step!.title)}
            </span>
          </p>
          {step ? (
            <>
              <p className="text-xs text-muted-foreground">
                {tx(step.sentence.text, step.sentence.values)}
              </p>
              {step.path ? (
                <p className="text-xs [overflow-wrap:anywhere]" data-testid="device-step-path">
                  {step.path}
                </p>
              ) : null}
            </>
          ) : null}
          {/* Check again stays on a ready platform: its helpers can still fail to start. */}
          <div className="flex flex-wrap items-center gap-2">
            {(step?.actions ?? []).map((action) => (
              <StepAction
                key={action.kind === "open" ? action.target : action.kind}
                action={action}
                environmentId={environmentId}
                state={state}
                machine={machine}
                here={here}
                disabled={disabled || checking}
                onAddHost={onAddHost}
                onDone={onCheck}
              />
            ))}
            <Button
              size="sm-multiline"
              className={WRAPS}
              variant="outline"
              disabled={disabled || checking}
              aria-label={`${tx("Check again")}: ${name}`}
              onClick={onCheck}
            >
              {checking ? tx("Checking…") : tx("Check again")}
            </Button>
          </div>
          {setup.details ? (
            <details className="text-xs text-muted-foreground" data-testid="device-step-details">
              <summary className="cursor-pointer">{tx("Details")}</summary>
              <p className="mt-1 whitespace-pre-line break-words">{setup.details}</p>
            </details>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function StepAction({
  action,
  environmentId,
  state,
  machine,
  here,
  disabled,
  onAddHost,
  onDone,
}: {
  readonly action: SetupAction;
  readonly environmentId: EnvironmentId;
  readonly state: DeviceServiceState;
  readonly machine: string;
  readonly here: boolean;
  readonly disabled: boolean;
  readonly onAddHost?: (() => void) | undefined;
  readonly onDone: () => void;
}) {
  const tx = useTx();
  const mayOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const mayConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const mayBrowse = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  // A refused or failed open turns the step into the by-hand one, with its link.
  const [byHand, setByHand] = useState(false);
  const open = useAtomCommand(deviceEnvironment.openSetupTarget, { reportFailure: false });
  const configure = useAtomCommand(deviceEnvironment.configure, { reportFailure: false });
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  const copy = (text: string) =>
    void navigator.clipboard?.writeText(text).then(
      () => setCopied(true),
      () => setCopied(false),
    );

  if (action.kind === "copy") {
    return (
      <>
        <code className="rounded-sm bg-muted px-1.5 py-0.5 text-xs [overflow-wrap:anywhere]">
          {action.command}
        </code>
        <Button size="sm-multiline" className={WRAPS} onClick={() => copy(action.command)}>
          {copied ? tx("Copied") : tx("Copy command")}
        </Button>
      </>
    );
  }

  if (action.kind === "add-host") {
    return onAddHost ? (
      <Button size="sm-multiline" className={WRAPS} disabled={disabled} onClick={onAddHost}>
        {tx("Add a Mac as a device host")}
      </Button>
    ) : null;
  }

  if (action.kind === "open") {
    const link = DEVICE_SETUP_TARGET_LINKS[action.target];
    // A machine without the list predates this step; one with an empty list has no desktop.
    const canOpen = mayOperate && !byHand && (state.setupTargets ?? []).includes(action.target);
    if (!canOpen) {
      return (
        <span className="flex flex-wrap items-center gap-2" data-testid="device-step-elsewhere">
          {failed ? (
            <span role="alert" className="text-xs text-destructive-foreground">
              {tx(failed, { machine })}
            </span>
          ) : null}
          <span className="text-xs font-medium">{tx("Do this on {machine}", { machine })}</span>
          {link ? (
            <Button
              size="sm-multiline"
              className={WRAPS}
              variant="outline"
              onClick={() => copy(link)}
            >
              {copied ? tx("Copied") : tx("Copy link")}
            </Button>
          ) : null}
        </span>
      );
    }
    const label = actionLabel(action, machine, here);
    return (
      <>
        <Button
          size="sm-multiline"
          className={WRAPS}
          disabled={disabled || pending}
          onClick={() => {
            setPending(true);
            setFailed(null);
            void open({ environmentId, input: { target: action.target } })
              .then((result) => {
                if (result._tag !== "Success" || !result.value.opened) {
                  setFailed("Could not open it on {machine}. Open it there yourself.");
                  setByHand(true);
                }
              })
              .finally(() => setPending(false));
          }}
        >
          {tx(label.text, label.values)}
        </Button>
        {failed ? (
          <span role="alert" className="text-xs text-destructive-foreground">
            {tx(failed, { machine })}
          </span>
        ) : null}
      </>
    );
  }

  // Choose SDK folder: the app's folder browser lists that machine's folders, here or remote.
  // A machine that sends no target list predates the saved folder and would drop it unsaved.
  if (state.setupTargets === undefined) return null;
  // Saving it needs the right to change settings and to run tools there; picking it, to list folders.
  if (!mayConfigure || !mayOperate || !mayBrowse) {
    return (
      <span className="text-xs font-medium" data-testid="device-step-elsewhere">
        {tx("Do this on {machine}", { machine })}
      </span>
    );
  }
  const save = () => {
    if (!folder) return;
    setPending(true);
    setFailed(null);
    void configure({ environmentId, input: { androidSdkPath: folder } })
      .then((result) => {
        if (result._tag !== "Success") {
          setFailed("The folder was not saved on {machine}.");
          return;
        }
        setBrowsing(false);
        onDone();
      })
      .finally(() => setPending(false));
  };
  return (
    <>
      <Button
        size="sm-multiline"
        className={WRAPS}
        disabled={disabled || pending}
        onClick={() => {
          // Each opening starts without a folder, so an earlier pick is never saved by mistake.
          setFolder(null);
          setFailed(null);
          setBrowsing((open) => !open);
        }}
      >
        {here ? tx("Choose SDK folder") : tx("Choose SDK folder on {machine}", { machine })}
      </Button>
      {browsing ? (
        <div className="basis-full space-y-2" data-testid="device-sdk-folder">
          <RemoteFolderBrowser
            machine={environmentId}
            start={state.androidSdkPath || "~/"}
            disabled={pending}
            onPick={setFolder}
          />
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {folder
              ? tx("Chosen: {folder}", { folder })
              : tx("Open the folder that holds platform-tools and emulator.")}
          </p>
          <Button
            size="sm-multiline"
            className={WRAPS}
            disabled={!folder || pending}
            onClick={save}
          >
            {pending ? tx("Saving…") : tx("Use this folder")}
          </Button>
        </div>
      ) : null}
      {failed ? (
        <span role="alert" className="text-xs text-destructive-foreground">
          {tx(failed, { machine })}
        </span>
      ) : null}
    </>
  );
}
