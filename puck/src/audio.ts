import { Audio, InterruptionModeIOS } from "expo-av";
import * as FileSystem from "expo-file-system/legacy";
import { base64ToBytes, bytesToBase64 } from "./base64";
import { pcm16ToWav, stripWavHeader } from "./wav";

/**
 * PCM16 mono 24 kHz — the Realtime API's native input format. iOS records
 * LINEARPCM WAV directly. Android's MediaRecorder can't produce WAV, so
 * push-to-talk is iOS-only until the WebRTC transport lands.
 */
const RECORDING_OPTIONS: Audio.RecordingOptions = {
  isMeteringEnabled: false,
  ios: {
    extension: ".wav",
    outputFormat: Audio.IOSOutputFormat.LINEARPCM,
    audioQuality: Audio.IOSAudioQuality.MAX,
    sampleRate: 24000,
    numberOfChannels: 1,
    bitRate: 384000,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  android: {
    extension: ".m4a",
    outputFormat: Audio.AndroidOutputFormat.MPEG_4,
    audioEncoder: Audio.AndroidAudioEncoder.AAC,
    sampleRate: 24000,
    numberOfChannels: 1,
    bitRate: 128000,
  },
  web: {},
};

export async function prepareAudio(): Promise<void> {
  const perm = await Audio.requestPermissionsAsync();
  if (!perm.granted) throw new Error("microphone permission denied");
  await Audio.setAudioModeAsync({
    allowsRecordingIOS: true,
    playsInSilentModeIOS: true,
    interruptionModeIOS: InterruptionModeIOS.DoNotMix,
  });
}

export async function startRecording(): Promise<Audio.Recording> {
  const { recording } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
  return recording;
}

/** Stop recording and return raw PCM16 as base64, ready for the realtime API. */
export async function stopRecording(recording: Audio.Recording): Promise<string> {
  await recording.stopAndUnloadAsync();
  const uri = recording.getURI();
  if (!uri) throw new Error("recording produced no file");
  const wavBase64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  const pcm = stripWavHeader(base64ToBytes(wavBase64));
  return bytesToBase64(pcm);
}

/** Wrap reply PCM in a WAV header, write to cache, play through the active route (BT earbuds). */
export async function playPcmReply(pcm: Uint8Array): Promise<void> {
  const wav = pcm16ToWav(pcm);
  const uri = `${FileSystem.cacheDirectory}aura-reply-${Date.now()}.wav`;
  await FileSystem.writeAsStringAsync(uri, bytesToBase64(wav), {
    encoding: FileSystem.EncodingType.Base64,
  });
  const { sound } = await Audio.Sound.createAsync({ uri }, { shouldPlay: true });
  sound.setOnPlaybackStatusUpdate((status) => {
    if (status.isLoaded && status.didJustFinish) {
      void sound.unloadAsync();
      void FileSystem.deleteAsync(uri, { idempotent: true });
    }
  });
}
