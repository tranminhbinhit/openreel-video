import type { LLMClient, LLMResponse, LLMTurnInput, LLMToolUse, LLMUsage, LoopMessage } from "@openreel/agent";

export interface AntigravityCLIConnection {
  cliPath?: string;
  model?: string;
  signal?: AbortSignal;
}

export const ANTIGRAVITY_RESPONSE_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    text: { type: "string" },
    toolUses: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          input: { type: "object" },
        },
        required: ["name", "input"],
      },
    },
  },
  required: ["text", "toolUses"],
});

interface OpenAIToolDef {
  type?: string;
  function?: {
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

function summarizeTools(tools: unknown[]): string {
  const lines: string[] = [];
  for (const raw of tools) {
    const def = raw as OpenAIToolDef;
    const fn = def?.function;
    if (!fn?.name) continue;
    const desc = fn.description ? ` - ${fn.description.split("\n")[0]}` : "";
    const params = fn.parameters ? ` | params: ${JSON.stringify(fn.parameters)}` : "";
    lines.push(`- ${fn.name}${desc}${params}`);
  }
  return lines.join("\n");
}

function serializeMessages(messages: LoopMessage[]): string {
  return messages
    .map((msg) => {
      if (msg.role === "user") {
        return `USER:\n${msg.content}`;
      }
      if (msg.role === "assistant") {
        const calls =
          msg.toolUses.length > 0
            ? `\nTOOL_CALLS: ${JSON.stringify(msg.toolUses)}`
            : "";
        return `ASSISTANT:\n${msg.content}${calls}`;
      }
      const results = msg.results.map((r) => ({
        toolUseId: r.toolUseId,
        isError: r.isError,
        content:
          typeof r.content === "string"
            ? r.content
            : r.content
                .map((b) => (b.type === "text" ? b.text : "[image omitted]"))
                .join("\n"),
      }));
      return `TOOL_RESULTS:\n${JSON.stringify(results)}`;
    })
    .join("\n\n");
}

export function buildAntigravityPrompt(input: LLMTurnInput): string {
  const sections: string[] = [
    "You are acting as the OpenReel AI Editor model backend.",
    "Respond ONLY with a valid JSON object matching this exact structure:",
    '{"text": "<reply to user or brief note>", "toolUses": [{"id": "call_1", "name": "<tool_name>", "input": {<arguments>}}]}',
    "Rules:",
    "- Do NOT use any local filesystem or shell tools of your own; ONLY emit OpenReel timeline tools in toolUses.",
    "- If you need to inspect or edit the timeline, populate toolUses with the exact tool names and argument schemas listed below.",
    "- If the task is complete or you are only answering the user, return toolUses as [].",
  ];

  if (input.system?.trim()) {
    sections.push(`SYSTEM INSTRUCTIONS:\n${input.system.trim()}`);
  }

  const toolsSummary = summarizeTools(input.tools);
  if (toolsSummary) {
    sections.push(`AVAILABLE OPENREEL TOOLS:\n${toolsSummary}`);
  }

  sections.push(`CONVERSATION:\n${serializeMessages(input.messages)}`);
  return sections.join("\n\n");
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

export function parseAntigravityResponse(
  raw: string,
  usage?: LLMUsage,
): LLMResponse {
  const candidate = extractJsonObject(raw);
  try {
    const parsed = JSON.parse(candidate) as {
      text?: unknown;
      toolUses?: unknown;
    };
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const text = typeof parsed.text === "string" ? parsed.text : "";
      const rawUses = Array.isArray(parsed.toolUses) ? parsed.toolUses : [];
      const toolUses: LLMToolUse[] = [];
      for (let i = 0; i < rawUses.length; i++) {
        const entry = rawUses[i] as Record<string, unknown> | null;
        if (!entry || typeof entry !== "object") continue;
        const name = typeof entry.name === "string" ? entry.name.trim() : "";
        if (!name) continue;
        const id =
          typeof entry.id === "string" && entry.id.trim()
            ? entry.id.trim()
            : `agy_call_${Date.now()}_${i}`;
        const input =
          entry.input && typeof entry.input === "object" && !Array.isArray(entry.input)
            ? (entry.input as Record<string, unknown>)
            : {};
        toolUses.push({ id, name, input });
      }
      return {
        text,
        toolUses,
        stopReason: toolUses.length > 0 ? "tool_use" : "end_turn",
        usage,
      };
    }
  } catch {
    // Fall back to plain text response when model replies without JSON wrapper
  }

  return {
    text: raw.trim(),
    toolUses: [],
    stopReason: "end_turn",
    usage,
  };
}

export function makeAntigravityCLIClient(
  options: AntigravityCLIConnection,
): LLMClient {
  return {
    async complete(input: LLMTurnInput): Promise<LLMResponse> {
      options.signal?.throwIfAborted();
      const bridge = window.openreel?.antigravity;
      if (!bridge) {
        throw new Error(
          "Antigravity CLI connection is only available in the OpenReel Desktop app.",
        );
      }

      const requestId =
        globalThis.crypto?.randomUUID?.() ??
        `agy-${Date.now()}-${Math.random().toString(36).slice(2)}`;

      const onAbort = () => {
        void bridge.cancel(requestId);
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      try {
        const prompt = buildAntigravityPrompt(input);
        const result = await bridge.complete({
          requestId,
          cliPath: options.cliPath?.trim() || undefined,
          model: options.model?.trim() || undefined,
          prompt,
          jsonSchema: ANTIGRAVITY_RESPONSE_SCHEMA,
        });
        options.signal?.throwIfAborted();
        return parseAntigravityResponse(result.response, result.usage);
      } finally {
        options.signal?.removeEventListener("abort", onAbort);
      }
    },
  };
}
