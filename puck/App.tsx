import { useCallback, useRef, useState } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { useAudioRecorder } from "expo-audio";
import { RealtimeSession, type SessionMode } from "./src/realtime";
import { checkHealth, type GatewayConn } from "./src/toolBridge";
import {
  prepareAudio,
  RECORDING_OPTIONS,
  ReplyPlayer,
  startRecording,
  stopRecording,
} from "./src/audio";
import { availableDevices, presentToDevices } from "./src/devices";

interface Line {
  id: string;
  role: "user" | "aura" | "system";
  text: string;
}

export default function App() {
  const [gatewayUrl, setGatewayUrl] = useState("http://10.0.0.10:8787");
  const [pairToken, setPairToken] = useState("");
  const [status, setStatus] = useState("not connected");
  const [mode, setMode] = useState<SessionMode>("ptt");
  const [lines, setLines] = useState<Line[]>([]);
  const [recording, setRecording] = useState(false);
  const session = useRef<RealtimeSession | null>(null);
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const player = useRef(new ReplyPlayer());
  /** Settles once the mic is running, so a quick tap can't stop it before it starts. */
  const recordingStarted = useRef<Promise<boolean> | null>(null);
  const devices = useRef(availableDevices());

  const addLine = useCallback((role: Line["role"], text: string) => {
    setLines((prev) => [...prev, { id: String(Date.now() + Math.random()), role, text }]);
    if (role !== "system") {
      void presentToDevices(devices.current, { type: "transcript", role, text });
    }
  }, []);

  const connect = useCallback(async () => {
    try {
      const conn: GatewayConn = { url: gatewayUrl.replace(/\/$/, ""), pairToken };
      setStatus("checking gateway…");
      if (!(await checkHealth(conn))) throw new Error("gateway unreachable");
      session.current?.close();
      player.current.stop();
      await prepareAudio(mode);
      session.current = new RealtimeSession(
        conn,
        {
          onStatus: setStatus,
          onTranscript: addLine,
          onAudioReply: (pcm) => player.current.play(pcm),
          onError: (err) => addLine("system", `error: ${err.message}`),
        },
        mode,
      );
      await session.current.connect();
    } catch (err) {
      setStatus(`failed: ${(err as Error).message}`);
    }
  }, [gatewayUrl, pairToken, mode, addLine]);

  const changeMode = useCallback((next: SessionMode) => {
    // A session can't change mode, so don't leave the other kind running behind this one's UI.
    session.current?.close();
    player.current.stop();
    setMode(next);
    setStatus("not connected");
  }, []);

  const pttDown = useCallback(async () => {
    if (!session.current?.connected || recordingStarted.current) return;
    player.current.stop();
    session.current.interrupt();
    setRecording(true);
    setStatus("listening…");
    recordingStarted.current = startRecording(recorder).then(
      () => true,
      (err: Error) => {
        addLine("system", `mic error: ${err.message}`);
        return false;
      },
    );
  }, [addLine, recorder]);

  const pttUp = useCallback(async () => {
    if (!recordingStarted.current) return;
    setRecording(false);
    try {
      if (await recordingStarted.current) {
        session.current?.sendUtterance(await stopRecording(recorder));
      }
    } catch (err) {
      addLine("system", `send error: ${(err as Error).message}`);
    } finally {
      recordingStarted.current = null;
    }
  }, [addLine, recorder]);

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <Text style={styles.title}>aura puck</Text>
      <TextInput
        style={styles.input}
        value={gatewayUrl}
        onChangeText={setGatewayUrl}
        placeholder="gateway URL (http://<mac-lan-ip>:8787)"
        placeholderTextColor="#666"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <TextInput
        style={styles.input}
        value={pairToken}
        onChangeText={setPairToken}
        placeholder="pairing token (printed by the gateway)"
        placeholderTextColor="#666"
        autoCapitalize="none"
        autoCorrect={false}
      />
      <View style={styles.modeRow}>
        {(["ptt", "handsfree"] as const).map((m) => (
          <Pressable
            key={m}
            style={[styles.modeButton, mode === m && styles.modeActive]}
            onPress={() => m !== mode && changeMode(m)}
          >
            <Text style={styles.modeText}>
              {m === "ptt" ? "push to talk" : "hands-free"}
            </Text>
          </Pressable>
        ))}
      </View>
      <Pressable style={styles.connect} onPress={connect}>
        <Text style={styles.connectText}>connect</Text>
      </Pressable>
      <Text style={styles.status}>{status}</Text>
      <FlatList
        style={styles.transcript}
        data={lines}
        keyExtractor={(l) => l.id}
        renderItem={({ item }) => (
          <Text style={[styles.line, item.role === "user" && styles.userLine]}>
            {item.role === "user" ? "you: " : item.role === "aura" ? "aura: " : ""}
            {item.text}
          </Text>
        )}
      />
      {mode === "ptt" ? (
        <Pressable
          style={[styles.ptt, recording && styles.pttActive]}
          onPressIn={pttDown}
          onPressOut={pttUp}
        >
          <Text style={styles.pttText}>{recording ? "listening…" : "hold to talk"}</Text>
        </Pressable>
      ) : (
        <Text style={styles.handsfreeHint}>
          hands-free: just speak — server VAD detects turns. Needs a dev build; audio routes
          through your paired glasses/earbuds.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#0b0b0f", paddingTop: 64, paddingHorizontal: 20 },
  title: { color: "#e8e6e3", fontSize: 22, fontWeight: "600", marginBottom: 16 },
  input: {
    backgroundColor: "#17171d",
    color: "#e8e6e3",
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    fontSize: 14,
  },
  connect: {
    backgroundColor: "#2b4bd6",
    borderRadius: 8,
    padding: 12,
    alignItems: "center",
    marginBottom: 8,
  },
  connectText: { color: "#fff", fontWeight: "600" },
  status: { color: "#8a877f", marginBottom: 12, fontSize: 13 },
  transcript: { flex: 1 },
  line: { color: "#c9c6c0", marginBottom: 6, fontSize: 15 },
  userLine: { color: "#7fa3ff" },
  ptt: {
    backgroundColor: "#1d1d25",
    borderRadius: 40,
    padding: 24,
    alignItems: "center",
    marginVertical: 24,
    borderWidth: 1,
    borderColor: "#2b4bd6",
  },
  pttActive: { backgroundColor: "#2b4bd6" },
  pttText: { color: "#e8e6e3", fontSize: 16, fontWeight: "600" },
  modeRow: { flexDirection: "row", gap: 8, marginBottom: 8 },
  modeButton: {
    flex: 1,
    backgroundColor: "#17171d",
    borderRadius: 8,
    padding: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#17171d",
  },
  modeActive: { borderColor: "#2b4bd6" },
  modeText: { color: "#c9c6c0", fontSize: 13 },
  handsfreeHint: { color: "#8a877f", fontSize: 13, marginVertical: 24, textAlign: "center" },
});
