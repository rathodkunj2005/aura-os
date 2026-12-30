import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesToBase64, base64ToBytes } from "../src/base64.ts";
import { stripWavHeader, pcm16ToWav, concatBytes } from "../src/wav.ts";

test("base64 round-trips and matches Buffer for all padding cases", () => {
  for (const n of [0, 1, 2, 3, 4, 5, 100, 1024, 48000]) {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i++) b[i] = (i * 37 + n) % 256;
    const enc = bytesToBase64(b);
    assert.equal(enc, Buffer.from(b).toString("base64"), `encode n=${n}`);
    assert.deepEqual(base64ToBytes(enc), b, `decode n=${n}`);
  }
});

test("wav header wrap/strip round-trips PCM16", () => {
  const pcm = new Uint8Array(4800);
  for (let i = 0; i < pcm.length; i++) pcm[i] = i % 251;
  const wav = pcm16ToWav(pcm);
  assert.equal(wav.length, 44 + pcm.length);
  assert.deepEqual(stripWavHeader(wav), pcm);
});

test("stripWavHeader finds audio behind the filler chunk iOS writes", () => {
  const wav = pcm16ToWav(new Uint8Array([1, 2, 3, 4]));
  const filler = new Uint8Array(8 + 4044); // puts the audio at 4096, as iOS does
  filler.set([...Buffer.from("FLLR")]);
  new DataView(filler.buffer).setUint32(4, 4044, true);
  const padded = concatBytes([wav.subarray(0, 36), filler, wav.subarray(36)]);
  assert.deepEqual(stripWavHeader(padded), new Uint8Array([1, 2, 3, 4]));
});

test("stripWavHeader rejects non-WAV bytes", () => {
  assert.throws(() => stripWavHeader(new Uint8Array(64)));
});

test("concatBytes preserves order and length", () => {
  const a = new Uint8Array([1, 2, 3]);
  const b = new Uint8Array([4, 5]);
  assert.deepEqual(concatBytes([a, b]), new Uint8Array([1, 2, 3, 4, 5]));
});
