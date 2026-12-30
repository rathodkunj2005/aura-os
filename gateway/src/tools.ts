import { HttpError } from "./errors.ts";
import { NoteStore } from "./notes.ts";
import type { AgentRunner } from "./openclaw.ts";

/** OpenAI Realtime function-tool schema (embedded into the session at token mint). */
export interface ToolDef {
  type: "function";
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, { type: "string"; description: string }>;
    required: string[];
  };
}

export interface ToolContext {
  agent: AgentRunner;
  dataDir: string;
}

type ToolArgs = Record<string, string>;

interface Tool {
  def: ToolDef;
  /** Where the arguments go, for the audit log. */
  runsOn: "local" | "openclaw(local)";
  handler: (args: ToolArgs, ctx: ToolContext) => Promise<string>;
}

const MAX_ARG_CHARS = 20_000;

const TOOLS: Tool[] = [
  {
    runsOn: "openclaw(local)",
    def: {
      type: "function",
      name: "delegate_task",
      description:
        "Delegate a multi-step task to the user's personal agent (web tasks, email, calendar, files, smart home). Use for anything requiring action in the real world.",
      parameters: {
        type: "object",
        properties: {
          task: { type: "string", description: "The task, stated completely and unambiguously." },
        },
        required: ["task"],
      },
    },
    handler: (args, ctx) => ctx.agent.run(args.task),
  },
  {
    runsOn: "openclaw(local)",
    def: {
      type: "function",
      name: "send_message",
      description: "Send a message to a person on the user's behalf via their usual channel.",
      parameters: {
        type: "object",
        properties: {
          recipient: { type: "string", description: "Who to message (name or handle)." },
          message: { type: "string", description: "The message body." },
        },
        required: ["recipient", "message"],
      },
    },
    handler: (args, ctx) =>
      ctx.agent.run(
        `Send this message to ${args.recipient}: "${args.message}". Confirm once sent, or say why you couldn't.`,
      ),
  },
  {
    runsOn: "local",
    def: {
      type: "function",
      name: "create_note",
      description: "Save a quick voice note for the user in a file on their own machine.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short title." },
          content: { type: "string", description: "Note body." },
        },
        required: ["title", "content"],
      },
    },
    handler: async (args, ctx) => {
      const note = await new NoteStore(ctx.dataDir).add(args.title, args.content);
      return `Saved note "${note.title}".`;
    },
  },
  {
    runsOn: "local",
    def: {
      type: "function",
      name: "recall_notes",
      description:
        "Look up notes the user saved earlier, including in past sessions. Use when they ask what they noted, saved or asked you to remember.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Key words to look for. Leave out to get the most recent notes.",
          },
        },
        required: [],
      },
    },
    handler: async (args, ctx) => {
      const notes = await new NoteStore(ctx.dataDir).search(args.query ?? "");
      if (notes.length === 0) return "No matching notes.";
      return JSON.stringify(notes);
    },
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.def.name, t]));

export function toolDefs(): ToolDef[] {
  return TOOLS.map((t) => t.def);
}

export function findTool(name: string): Tool {
  const tool = BY_NAME.get(name);
  if (!tool) throw new HttpError(404, "unknown tool");
  return tool;
}

/** The model writes these arguments, so check them against the schema it was given. */
export function checkArgs(def: ToolDef, raw: Record<string, unknown>): ToolArgs {
  const args: ToolArgs = {};
  for (const name of Object.keys(def.parameters.properties)) {
    const value = Object.hasOwn(raw, name) ? raw[name] : undefined;
    const required = def.parameters.required.includes(name);
    if (value === undefined || value === null) {
      if (required) throw new HttpError(400, `${def.name} needs "${name}"`);
      continue;
    }
    if (typeof value !== "string") throw new HttpError(400, `"${name}" must be text`);
    if (required && !value.trim()) throw new HttpError(400, `${def.name} needs "${name}"`);
    if (value.length > MAX_ARG_CHARS) throw new HttpError(413, `"${name}" is too long`);
    args[name] = value;
  }
  return args;
}

export async function dispatchTool(
  name: string,
  raw: Record<string, unknown>,
  ctx: ToolContext,
): Promise<string> {
  const tool = findTool(name);
  return tool.handler(checkArgs(tool.def, raw), ctx);
}
