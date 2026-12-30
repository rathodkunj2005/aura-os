import { Platform } from "react-native";
import {
  AudioQuality,
  createAudioPlayer,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioRecorder,
  type RecordingOptions,
} from "expo-audio";
import * as FileSystem from "expo-file-system/legacy";
import { base64ToBytes, bytesToBase64 } from "./base64.ts";
import { pcm16ToWav, stripWavHeader } from "./wav.ts";

/**
 * PCM16 mono 24 kHz — the Realtime API's native input format, which iOS
 * records directly. Android's recorder can't produce PCM. expo-audio's raw
 * stream could, but on iOS that stream ignores Bluetooth microphones, so the
 * recorder stays: hearing the glasses is the point.
 */
export const RECORDING_OPTIONS: RecordingOptions = {
  extension: ".wav",
  sampleRate: 24000,
  numberOfChannels: 1,
  bitRate: 384000,
  ios: {
    outputFormat: IOSOutputFormat.LINEARPCM,
    audioQuality: AudioQuality.MAX,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  android: { outputFormat: "mpeg4", audioEncoder: "aac" },
  web: {},
};

export async function prepareAudio(mode: "ptt" | "handsfree"): Promise<void> {
  if (mode === "ptt" && Platform.OS !== "ios") {
    throw new Error("push to talk is iPhone only; use hands-free");
  }
  const { granted } = await requestRecordingPermissionsAsync();
  if (!granted) throw new Error("microphone permission denied");
  await setAudioModeAsync({
    allowsRecording: true, // also what lets iOS pick a Bluetooth microphone
    playsInSilentMode: true,
    interruptionMode: "doNotMix",
    shouldPlayInBackground: mode === "handsfree",
  });
}

export async function startRecording(recorder: AudioRecorder): Promise<void> {
  await recorder.prepareToRecordAsync();
  recorder.record();
}

/** Stop recording and return raw PCM16 as base64, ready for the realtime API. */
export async function stopRecording(recorder: AudioRecorder): Promise<string> {
  await recorder.stop();
  const uri = recorder.uri;
  if (!uri) throw new Error("recording produced no file");
  try {
    const wavBase64 = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return bytesToBase64(stripWavHeader(base64ToBytes(wavBase64)));
  } finally {
    // Don't leave recordings of the wearer's voice in the app's cache.
    await FileSystem.deleteAsync(uri, { idempotent: true });
  }
}

/** Plays replies through the active route (BT earbuds/glasses), one at a time. */
export class ReplyPlayer {
  private stopCurrent: (() => void) | null = null;

  /** Resolves once the reply is audible, or was stopped before it got that far. */
  async play(pcm: Uint8Array): Promise<void> {
    this.stop();
    const uri = `${FileSystem.cacheDirectory}aura-reply-${Date.now()}.wav`;
    let player: AudioPlayer | null = null;
    let done = false;
    let started = () => {};
    const finish = () => {
      if (done) return;
      done = true;
      player?.remove();
      void FileSystem.deleteAsync(uri, { idempotent: true });
      if (this.stopCurrent === finish) this.stopCurrent = null;
      started();
    };
    this.stopCurrent = finish;

    try {
      await FileSystem.writeAsStringAsync(uri, bytesToBase64(pcm16ToWav(pcm)), {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (done) {
        // Stopped while the file was being written.
        await FileSystem.deleteAsync(uri, { idempotent: true });
        return;
      }
      const current = createAudioPlayer({ uri }, { updateInterval: 50 });
      player = current;
      await new Promise<void>((resolve, reject) => {
        started = resolve;
        current.addListener("playbackStatusUpdate", (status) => {
          if (status.error) {
            reject(new Error(`playback failed: ${status.error}`));
            finish();
            return;
          }
          if (status.playing) resolve();
          if (status.didJustFinish) finish();
        });
        current.play();
      });
    } catch (err) {
      finish();
      throw err;
    }
  }

  stop(): void {
    this.stopCurrent?.();
  }
}
