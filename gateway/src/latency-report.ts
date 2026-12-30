// `npm run latency`: how fast real turns were, from the puck's own timings.
import { loadConfig } from "./config.ts";
import { LatencyLog, summarize, TARGET_MS } from "./latency.ts";

const timings = await new LatencyLog(loadConfig().dataDir).read();
if (timings.length === 0) {
  console.log("No turns recorded yet. Connect the puck and talk to it, then run this again.");
} else {
  console.log(`Time from end of speech to spoken reply, last ${timings.length} turns.`);
  console.log(`Tool turns are timed to the confirmation; the target is under ${TARGET_MS} ms.\n`);
  console.table(
    Object.fromEntries(
      summarize(timings).map((g) => [
        g.label,
        {
          turns: g.turns,
          "p50 ms": g.p50,
          "p95 ms": g.p95,
          "under target": `${g.withinTarget}/${g.turns}`,
        },
      ]),
    ),
  );
}
