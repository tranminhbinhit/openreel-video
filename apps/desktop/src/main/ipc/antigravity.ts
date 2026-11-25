import { spawn, type ChildProcess } from "node:child_process";

export interface AntigravityModelInfo {
  id: string;
  label: string;
}

export interface AntigravityProbeResult {
  available: boolean;
  cliPath: string;
  models: AntigravityModelInfo[];
  error?: string;
}

export interface AntigravityCompleteArgs {
  requestId: string;
  cliPath?: string;
  model?: string;
  prompt: string;
  jsonSchema?: string;
}

export interface AntigravityCompleteResult {
  response: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
  };
}

const activeProcesses = new Map<string, ChildProcess>();

function resolveCliCommand(cliPath?: string): string {
  const trimmed = cliPath?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : "agy";
}

export function parseAgyModelsOutput(stdout: string): AntigravityModelInfo[] {
  const models: AntigravityModelInfo[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Fetching ")) continue;
    const tabIdx = line.indexOf("\t");
    if (tabIdx > 0) {
      const id = line.slice(0, tabIdx).trim();
      const label = line.slice(tabIdx + 1).trim() || id;
      if (id) models.push({ id, label });
    }
  }
  return models;
}

export async function probeAntigravityCli(args: {
  cliPath?: string;
}): Promise<AntigravityProbeResult> {
  const cliPath = resolveCliCommand(args.cliPath);

  return new Promise<AntigravityProbeResult>((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const child = spawn(cliPath, ["models"], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolve({
        available: false,
        cliPath,
        models: [],
        error: "Timed out while probing Antigravity CLI.",
      });
    }, 15000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const message =
        err.code === "ENOENT"
          ? `Antigravity CLI ("${cliPath}") was not found in PATH.`
          : err.message;
      resolve({ available: false, cliPath, models: [], error: message });
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const models = parseAgyModelsOutput(stdout);
      if (code === 0) {
        resolve({ available: true, cliPath, models });
      } else {
        resolve({
          available: false,
          cliPath,
          models,
          error: (stderr || stdout || `CLI exited with code ${code}`).trim(),
        });
      }
    });
  });
}

export function parseStreamJsonResult(stdout: string): {
  response: string;
  error?: string;
  usage?: { inputTokens: number; outputTokens: number };
} {
  let resultResponse: string | null = null;
  let resultError: string | undefined;
  let usage: { inputTokens: number; outputTokens: number } | undefined;
  let deltaFallback = "";

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as {
        event?: unknown;
        result?: {
          response?: unknown;
          status?: unknown;
          error?: unknown;
          usage?: { input_tokens?: unknown; output_tokens?: unknown };
        };
        step_update?: {
          step_type?: unknown;
          text_delta?: unknown;
        };
      };
      if (
        parsed.event === "step_update" &&
        parsed.step_update?.step_type === "agent_response" &&
        typeof parsed.step_update.text_delta === "string"
      ) {
        deltaFallback += parsed.step_update.text_delta;
      } else if (parsed.event === "result" && parsed.result) {
        if (typeof parsed.result.error === "string" && parsed.result.error) {
          resultError = parsed.result.error;
        }
        if (typeof parsed.result.response === "string") {
          resultResponse = parsed.result.response;
        }
        const inputTokens =
          typeof parsed.result.usage?.input_tokens === "number"
            ? parsed.result.usage.input_tokens
            : 0;
        const outputTokens =
          typeof parsed.result.usage?.output_tokens === "number"
            ? parsed.result.usage.output_tokens
            : 0;
        if (inputTokens || outputTokens) {
          usage = { inputTokens, outputTokens };
        }
      }
    } catch {
      // Ignore non-JSON log lines
    }
  }

  return {
    response: resultResponse ?? (deltaFallback || stdout.trim()),
    error: resultError,
    usage,
  };
}

export async function completeAntigravityCli(
  args: AntigravityCompleteArgs,
): Promise<AntigravityCompleteResult> {
  const cliPath = resolveCliCommand(args.cliPath);
  const cliArgs: string[] = [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--disable-slash-commands",
  ];

  const model = args.model?.trim();
  if (model) {
    cliArgs.push("--model", model);
  }
  if (args.jsonSchema?.trim()) {
    cliArgs.push("--json-schema", args.jsonSchema.trim());
  }

  return new Promise<AntigravityCompleteResult>((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;

    const child = spawn(cliPath, cliArgs, {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    activeProcesses.set(args.requestId, child);

    const cleanup = () => {
      activeProcesses.delete(args.requestId);
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      cleanup();
      const message =
        err.code === "ENOENT"
          ? `Antigravity CLI ("${cliPath}") was not found. Install agy or configure its path in Settings → AI Editor.`
          : err.message;
      reject(new Error(message));
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (signal === "SIGTERM" || signal === "SIGKILL") {
        reject(new Error("Antigravity CLI request was cancelled."));
        return;
      }

      const parsed = parseStreamJsonResult(stdout);
      if (parsed.error) {
        reject(new Error(`Antigravity CLI: ${parsed.error}`));
        return;
      }

      if (code !== 0) {
        const detail = (stderr || stdout).trim().slice(0, 400);
        reject(
          new Error(
            detail
              ? `Antigravity CLI error: ${detail}`
              : `Antigravity CLI exited with code ${code}.`,
          ),
        );
        return;
      }

      resolve({
        response: parsed.response,
        usage: parsed.usage,
      });
    });

    // Send prompt over stdin as NDJSON to avoid Windows CreateProcess ENAMETOOLONG limit.
    try {
      const payload = JSON.stringify({
        event: "user",
        message: { content: args.prompt },
      });
      child.stdin?.write(`${payload}\n`);
      child.stdin?.end();
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        child.kill();
        reject(
          err instanceof Error
            ? err
            : new Error("Failed to send prompt to Antigravity CLI."),
        );
      }
    }
  });
}

export function cancelAntigravityCli(args: { requestId: string }): void {
  const child = activeProcesses.get(args.requestId);
  if (child) {
    activeProcesses.delete(args.requestId);
    try {
      child.kill();
    } catch {
      // ignore if already exited
    }
  }
}

export function cancelAllAntigravityRequests(): void {
  for (const [id, child] of activeProcesses) {
    activeProcesses.delete(id);
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
}
