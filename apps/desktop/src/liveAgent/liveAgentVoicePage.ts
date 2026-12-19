/**
 * The page of the hidden Persi Jarvis voice window (1953, route B), as one self-contained string.
 * No Electron import: the window and the headless page check load the same text.
 *
 * It holds the WebRTC peer and nothing else. The helper keeps the microphone: its 24 kHz PCM16
 * frames come in over the port and an AudioWorklet plays them into the outgoing track. The remote
 * audio is read by a second worklet and goes back over the port as 24 kHz PCM16 only while the
 * playback gate is open (a Persi line is being spoken); the helper plays it, so the window itself
 * never makes a sound. While remote audio is audible, or the helper says it plays, the outgoing
 * track is disabled and sends silence (half duplex).
 *
 * Only a fixed few data channel events go up: a model id from `session.started` or
 * `session.updated`, and that an `error` came. No transcript, handoff or other event leaves the
 * page, so nothing in it can start a turn.
 *
 * Why a file page: a `data:` page is not a secure context, so it has no AudioWorklet. A `file:`
 * page is, but cannot load a worklet from a file or Blob URL; a `data:` module works (checked in
 * headless Chromium, December 18, 2026).
 */

/** The marker the preload posts with the port, to the page's own window. */
export const VOICE_PAGE_PORT = "persi-jarvis-voice-port";

/** The IPC channel main uses once to give the preload that port. */
export const VOICE_WINDOW_PORT_CHANNEL = "live-agent-voice:port";

/** One block of remote audio sent up: 100 ms of 24 kHz PCM16, within the helper's chunk cap. */
export const VOICE_PAGE_BLOCK_SAMPLES = 2_400;

/** Remote audio above this RMS is audible: the outgoing track is off until it falls quiet. */
export const VOICE_PAGE_LOUD_RMS = 0.01;

/** The outgoing track turns back on this long after remote audio fell quiet. */
export const VOICE_PAGE_QUIET_MS = 300;

/** A span the server never closes ends here at the latest. */
export const VOICE_PAGE_MAX_SPAN_MS = 60_000;

/** Microphone audio the page keeps for the outgoing track, at most: older samples go first. */
export const VOICE_PAGE_MAX_QUEUE_SAMPLES = 24_000;

/** How long the offer waits for ICE gathering before it goes with what it has. */
export const VOICE_PAGE_GATHER_MS = 2_500;

const WORKLET = String.raw`
const BLOCK = ${VOICE_PAGE_BLOCK_SAMPLES};
const MAX = ${VOICE_PAGE_MAX_QUEUE_SAMPLES};
class PersiIn extends AudioWorkletProcessor {
  constructor() {
    super();
    this.queue = [];
    this.head = 0;
    this.size = 0;
    this.port.onmessage = (e) => {
      const data = e.data;
      if (!(data instanceof ArrayBuffer) || data.byteLength % 2 !== 0) return;
      const pcm = new Int16Array(data);
      const f = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
      this.queue.push(f);
      this.size += f.length;
      while (this.size > MAX && this.queue.length > 1) {
        const old = this.queue.shift();
        this.size -= old.length - this.head;
        this.head = 0;
      }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0][0];
    let i = 0;
    while (i < out.length && this.queue.length > 0) {
      const cur = this.queue[0];
      const n = Math.min(out.length - i, cur.length - this.head);
      out.set(cur.subarray(this.head, this.head + n), i);
      i += n;
      this.head += n;
      this.size -= n;
      if (this.head >= cur.length) {
        this.queue.shift();
        this.head = 0;
      }
    }
    if (i < out.length) out.fill(0, i);
    return true;
  }
}
class PersiOut extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Float32Array(BLOCK);
    this.n = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    const len = input ? input.length : 128;
    for (let i = 0; i < len; i++) {
      this.block[this.n++] = input ? input[i] : 0;
      if (this.n === BLOCK) {
        let sum = 0;
        const pcm = new Int16Array(BLOCK);
        for (let j = 0; j < BLOCK; j++) {
          const v = Math.max(-1, Math.min(1, this.block[j]));
          sum += v * v;
          pcm[j] = v < 0 ? v * 32768 : v * 32767;
        }
        this.port.postMessage({ pcm: pcm.buffer, rms: Math.sqrt(sum / BLOCK) }, [pcm.buffer]);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor("persi-in", PersiIn);
registerProcessor("persi-out", PersiOut);
`;

const SCRIPT = String.raw`
"use strict";
(() => {
  const MARK = ${JSON.stringify(VOICE_PAGE_PORT)};
  const WORKLET_URL = ${JSON.stringify(`data:text/javascript;charset=utf-8,${encodeURIComponent(WORKLET)}`)};
  const LOUD = ${VOICE_PAGE_LOUD_RMS};
  const QUIET_MS = ${VOICE_PAGE_QUIET_MS};
  const MAX_SPAN_MS = ${VOICE_PAGE_MAX_SPAN_MS};
  const GATHER_MS = ${VOICE_PAGE_GATHER_MS};
  let port = null;
  let ctx = null;
  let pc = null;
  let inNode = null;
  let sender = null;
  let player = null;
  let gate = false;
  let gateTimer = 0;
  let helperPlaying = false;
  let audibleUntil = 0;
  let closed = false;
  let offered = false;

  const send = (message) => {
    if (port !== null && !closed) port.postMessage(message);
  };
  const quietSender = () => {
    if (sender === null || sender.track === null) return;
    sender.track.enabled = !(helperPlaying || performance.now() < audibleUntil);
  };
  const shut = () => {
    gate = false;
    clearTimeout(gateTimer);
    gateTimer = 0;
  };

  const block = (data) => {
    if (closed || !data || !(data.pcm instanceof ArrayBuffer) || typeof data.rms !== "number") return;
    // Outside a span the remote audio plays to nobody: it is never sent up.
    if (!gate) return;
    if (data.rms > LOUD) audibleUntil = performance.now() + QUIET_MS;
    quietSender();
    send({ t: "audio", pcm: new Uint8Array(data.pcm) });
  };

  const remote = (stream) => {
    if (closed || ctx === null || player !== null) return;
    // Chromium hands WebAudio a remote track's samples only while a media element plays it too.
    player = new Audio();
    player.muted = true;
    player.srcObject = stream;
    player.play().catch(() => undefined);
    const source = ctx.createMediaStreamSource(stream);
    const out = new AudioWorkletNode(ctx, "persi-out", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    out.port.onmessage = (e) => block(e.data);
    const silent = ctx.createGain();
    silent.gain.value = 0;
    source.connect(out);
    out.connect(silent);
    silent.connect(ctx.destination);
  };

  const event = (text) => {
    if (closed || typeof text !== "string" || text.length > 65536) return;
    let j;
    try {
      j = JSON.parse(text);
    } catch {
      return;
    }
    if (!j || typeof j !== "object") return;
    if (j.type === "session.started" || j.type === "session.updated") {
      const model =
        typeof j.model === "string"
          ? j.model
          : j.session && typeof j.session === "object" && typeof j.session.model === "string"
            ? j.session.model
            : null;
      if (model !== null && model.length <= 40) send({ t: "model", model });
    } else if (j.type === "error") send({ t: "fault" });
  };

  const offer = async () => {
    if (offered || closed) return;
    offered = true;
    try {
      ctx = new AudioContext({ sampleRate: 24000, latencyHint: "interactive" });
      await ctx.audioWorklet.addModule(WORKLET_URL);
      inNode = new AudioWorkletNode(ctx, "persi-in", {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      const dest = ctx.createMediaStreamDestination();
      dest.channelCount = 1;
      inNode.connect(dest);
      await ctx.resume().catch(() => undefined);
      pc = new RTCPeerConnection();
      const channel = pc.createDataChannel("oai-events");
      channel.onmessage = (e) => event(e.data);
      sender = pc.addTrack(dest.stream.getAudioTracks()[0], dest.stream);
      pc.ontrack = (e) => remote(e.streams[0] || new MediaStream([e.track]));
      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        if (state === "connected") send({ t: "state", state: "connected" });
        else if (state === "failed" || state === "closed") send({ t: "state", state: "failed" });
      };
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise((resolve) => {
        if (pc.iceGatheringState === "complete") return resolve();
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === "complete") resolve();
        };
        setTimeout(resolve, GATHER_MS);
      });
      if (!closed) send({ t: "offer", sdp: pc.localDescription.sdp });
    } catch {
      send({ t: "state", state: "failed" });
    }
  };

  const close = () => {
    shut();
    closed = true;
    try {
      if (pc !== null) pc.close();
    } catch {}
    try {
      if (player !== null) player.srcObject = null;
    } catch {}
    if (ctx !== null) ctx.close().catch(() => undefined);
  };

  const fromMain = (e) => {
    const m = e.data;
    if (closed || !m || typeof m !== "object") return;
    switch (m.t) {
      case "offer":
        void offer();
        return;
      case "answer":
        if (pc !== null && typeof m.sdp === "string")
          pc.setRemoteDescription({ type: "answer", sdp: m.sdp }).catch(() =>
            send({ t: "state", state: "failed" }),
          );
        return;
      case "pcm": {
        if (inNode === null || !(m.pcm instanceof Uint8Array) || m.pcm.byteLength % 2 !== 0) return;
        const copy = m.pcm.slice().buffer;
        inNode.port.postMessage(copy, [copy]);
        return;
      }
      case "line":
        shut();
        if (m.on === true) {
          gate = true;
          const cap = typeof m.capMs === "number" && m.capMs > 0 ? m.capMs : MAX_SPAN_MS;
          gateTimer = setTimeout(shut, Math.min(cap, MAX_SPAN_MS));
        }
        return;
      case "interrupt":
        shut();
        return;
      case "playing":
        helperPlaying = m.on === true;
        quietSender();
        return;
      case "close":
        close();
        return;
    }
  };

  window.addEventListener("message", (e) => {
    if (port !== null || e.source !== window || e.data !== MARK || e.ports.length !== 1) return;
    port = e.ports[0];
    port.onmessage = fromMain;
    port.start();
    send({ t: "ready" });
  });
  // The quiet tail ends on a timer too, when no more remote blocks come.
  setInterval(quietSender, 100);
})();
`;

/** The whole page. Its policy allows inline script and the `data:` worklet module, nothing else. */
export function voicePageHtml(): string {
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' data:">
<title>Persi Jarvis voice</title></head>
<body><script>${SCRIPT}</script></body></html>`;
}
