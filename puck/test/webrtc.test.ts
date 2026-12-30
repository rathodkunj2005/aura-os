import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { WebRtcTransport, type WebRtcModule } from "../src/transports/webrtc.ts";

function setup(t: TestContext, sdpStatus = 200) {
  t.mock.method(globalThis, "fetch", async () => new Response("answer", { status: sdpStatus }));
  const listeners: Record<string, (ev: { data?: unknown }) => void> = {};
  const mic = { stopped: 0, stop: () => void mic.stopped++ };
  const channel = {
    readyState: "connecting",
    send: () => {},
    addEventListener: (type: string, fn: () => void) => void (listeners[`dc ${type}`] = fn),
  };
  let pc: { connectionState: string };
  const module = {
    RTCPeerConnection: class {
      connectionState = "new";
      constructor() {
        pc = this;
      }
      addTrack() {}
      createDataChannel = () => channel;
      createOffer = async () => ({ sdp: "offer", type: "offer" });
      async setLocalDescription() {}
      async setRemoteDescription() {}
      addEventListener(type: string, fn: () => void) {
        listeners[`pc ${type}`] = fn;
      }
      close() {
        // Real ones fire these while closing.
        this.connectionState = "closed";
        listeners["pc connectionstatechange"]?.({});
        listeners["dc close"]?.({});
      }
    },
    mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [mic] }) },
  } as unknown as WebRtcModule;
  const seen: string[] = [];
  const transport = new WebRtcTransport(() => module);
  const connect = () =>
    transport.connect(
      { token: "ek", model: "m" },
      {
        onOpen: () => seen.push("open"),
        onClose: () => seen.push("close"),
        onError: (err) => seen.push(err.message),
        onEvent: (ev) => seen.push(String(ev.type)),
      },
    );
  return { transport, connect, seen, mic, listeners, setState: (s: string) => {
    pc.connectionState = s;
    listeners["pc connectionstatechange"]({});
  } };
}

test("closing releases the microphone and isn't reported as a drop", async (t) => {
  const { transport, connect, seen, mic } = setup(t);
  await connect();
  assert.equal(mic.stopped, 0);
  transport.close();
  assert.equal(mic.stopped, 1);
  assert.deepEqual(seen, []);
});

test("a failed connection releases the microphone", async (t) => {
  const { connect, mic } = setup(t, 500);
  await assert.rejects(connect(), /SDP exchange failed \(500\)/);
  assert.equal(mic.stopped, 1);
});

test("losing the network is reported once; a wobble isn't", async (t) => {
  const { connect, seen, mic, setState } = setup(t);
  await connect();
  setState("disconnected");
  assert.deepEqual(seen, []);
  setState("failed");
  assert.deepEqual(seen, ["close"]);
  assert.equal(mic.stopped, 1);
});
