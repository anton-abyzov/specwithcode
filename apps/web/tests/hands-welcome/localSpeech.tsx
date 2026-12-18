// The local speech model (1923) over a stand-in host, for the first-run window and the Settings
// row. ?localmodel=<a key of LOCAL_MODEL_STATES> turns local speech on and starts the model in
// that state; Download, Cancel, Try again and Remove move it as the host would, and each call is
// counted in window.__localSpeech. Nothing is downloaded.
import type { SpeechModelStatus } from "@specweave-studio/contracts";
import { useMemo, useState, type ReactNode } from "react";
import { LocalSpeechSeam } from "../../src/components/settings/LocalSpeechModel";

const TOTAL = 671_000_000;
const base: SpeechModelStatus = {
  model: "parakeet-v3",
  state: "absent",
  receivedBytes: 0,
  totalBytes: TOTAL,
  directory: "/fixture/voice/parakeet-tdt-0.6b-v3-int8",
  error: null,
};
export const LOCAL_MODEL_STATES: Record<string, SpeechModelStatus> = {
  absent: base,
  partial: { ...base, receivedBytes: 288_000_000 },
  downloading: { ...base, state: "downloading", receivedBytes: 282_000_000 },
  verifying: { ...base, state: "verifying", receivedBytes: TOTAL },
  failed: {
    ...base,
    state: "failed",
    receivedBytes: 0,
    error: {
      code: "not_published",
      message:
        "This model is no longer published where the app expects it. Update Persi to download it.",
    },
  },
  ready: { ...base, state: "ready", receivedBytes: TOTAL },
};

declare global {
  interface Window {
    __localSpeech?: Record<string, number>;
  }
}

/** Wraps a page in the seam when ?localmodel= names a state; otherwise renders it unchanged. */
export function LocalSpeechHost(props: { readonly children: ReactNode }) {
  const params = new URLSearchParams(location.search);
  const start = LOCAL_MODEL_STATES[params.get("localmodel") ?? ""];
  if (!start) return <>{props.children}</>;
  return (
    <FakeHost start={start} canChange={params.get("localscope") !== "read"}>
      {props.children}
    </FakeHost>
  );
}

function FakeHost(props: {
  readonly start: SpeechModelStatus;
  readonly canChange: boolean;
  readonly children: ReactNode;
}) {
  const [status, setStatus] = useState(props.start);
  const value = useMemo(() => {
    const calls = (window.__localSpeech ??= {});
    const call = (name: string, next: SpeechModelStatus) => () => {
      calls[name] = (calls[name] ?? 0) + 1;
      setStatus(next);
    };
    const model = {
      status,
      canRead: true,
      canChange: props.canChange,
      pending: false,
      failure: null,
      download: call("download", { ...base, state: "downloading", receivedBytes: 6_710_000 }),
      cancel: call("cancel", { ...status, state: "absent" }),
      verify: call("verify", { ...status, state: "verifying", error: null }),
      remove: call("remove", base),
    };
    return { model };
  }, [status, props.canChange]);
  return <LocalSpeechSeam.Provider value={value}>{props.children}</LocalSpeechSeam.Provider>;
}
