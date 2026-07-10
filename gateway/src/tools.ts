import { appendFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { AgentRunner } from "./openclaw.ts";

/** OpenAI Realtime function-tool schema (embedded into the session at token mint). */
export interface ToolDef {
  type: "function";
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolContext {
  agent: AgentRunner;
  dataDir: string;
}

type ToolHandler = (args: Record<string, string>, ctx: ToolContext) => Promise<string>;

interface Tool {
  def: ToolDef;
  handler: ToolHandler;
}

const tools: Record<string, Tool> = {
  delegate_task: {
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

  send_message: {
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

  create_note: {
    def: {
      type: "function",
      name: "create_note",
      description: "Save a quick voice note for the user. Runs locally; nothing leaves the machine.",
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
      await mkdir(ctx.dataDir, { recursive: true });
      const stamp = new Date().toISOString();
      await appendFile(
        join(ctx.dataDir, "notes.md"),
        `\n## ${args.title} (${stamp})\n\n${args.content}\n`,
        "utf8",
      );
      return `Saved note "${args.title}".`;
    },
  },
};

export function toolDefs(): ToolDef[] {
  return Object.values(tools).map((t) => t.def);
}

export async function dispatchTool(
  name: string,
  args: Record<string, string>,
  ctx: ToolContext,
): Promise<string> {
  const tool = tools[name];
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  return tool.handler(args, ctx);
}
