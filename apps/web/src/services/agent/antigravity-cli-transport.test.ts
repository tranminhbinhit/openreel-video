import { describe, expect, it, vi, afterEach } from "vitest";
import {
  buildAntigravityPrompt,
  makeAntigravityCLIClient,
  parseAntigravityResponse,
} from "./antigravity-cli-transport";

describe("antigravity-cli-transport", () => {
  afterEach(() => {
    delete (window as { openreel?: unknown }).openreel;
    vi.restoreAllMocks();
  });

  it("parses JSON responses with toolUses and usage", () => {
    const parsed = parseAntigravityResponse(
      '{"text":"Adding title","toolUses":[{"id":"t1","name":"add_text","input":{"text":"Hello"}}]}',
      { inputTokens: 120, outputTokens: 30 },
    );
    expect(parsed).toEqual({
      text: "Adding title",
      toolUses: [{ id: "t1", name: "add_text", input: { text: "Hello" } }],
      stopReason: "tool_use",
      usage: { inputTokens: 120, outputTokens: 30 },
    });
  });

  it("extracts JSON inside markdown fences and falls back to plain text", () => {
    const fenced = parseAntigravityResponse(
      '```json\n{"text":"Done","toolUses":[]}\n```',
    );
    expect(fenced.text).toBe("Done");
    expect(fenced.stopReason).toBe("end_turn");

    const plain = parseAntigravityResponse("Plain answer without JSON");
    expect(plain.text).toBe("Plain answer without JSON");
    expect(plain.toolUses).toEqual([]);
  });

  it("builds prompt containing system, tools, and conversation", () => {
    const prompt = buildAntigravityPrompt({
      system: "Be concise.",
      tools: [
        {
          type: "function",
          function: {
            name: "list_timeline",
            description: "List tracks and clips",
            parameters: { type: "object", properties: {} },
          },
        },
      ],
      messages: [{ role: "user", content: "What is on my timeline?" }],
    });
    expect(prompt).toContain("Be concise.");
    expect(prompt).toContain("list_timeline");
    expect(prompt).toContain("What is on my timeline?");
  });

  it("invokes window.openreel.antigravity.complete and cancels on abort", async () => {
    const complete = vi.fn().mockResolvedValue({
      response: '{"text":"OK","toolUses":[]}',
      usage: { inputTokens: 10, outputTokens: 5 },
    });
    const cancel = vi.fn().mockResolvedValue(undefined);
    (window as unknown as { openreel: unknown }).openreel = {
      antigravity: { complete, cancel, probe: vi.fn() },
    };

    const client = makeAntigravityCLIClient({
      cliPath: "agy",
      model: "gemini-4-neon-medium",
    });
    const res = await client.complete({
      messages: [{ role: "user", content: "hi" }],
      tools: [],
    });
    expect(res.text).toBe("OK");
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({
        cliPath: "agy",
        model: "gemini-4-neon-medium",
      }),
    );
  });
});
