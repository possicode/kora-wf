import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { NodeResult } from "./types.js";
import { nodeResultSchema } from "./types.js";

export interface NodeExecutionRequest {
  projectRoot: string;
  nodeId: string;
  nodeDir: string;
  prompt: string;
  schemaPath: string;
  threadId?: string;
}

export interface NodeExecutionResponse {
  result: NodeResult;
  threadId: string;
}

export interface NodeRunner {
  run(request: NodeExecutionRequest): Promise<NodeExecutionResponse>;
}

export class CodexNodeRunner implements NodeRunner {
  async run(request: NodeExecutionRequest): Promise<NodeExecutionResponse> {
    const logsDir = path.join(request.nodeDir, "logs");
    const resultPath = path.join(request.nodeDir, "result.json");
    const eventsPath = path.join(logsDir, "codex.jsonl");
    const stderrPath = path.join(logsDir, "stderr.log");
    await mkdir(logsDir, { recursive: true });

    const args = request.threadId
      ? [
          "exec",
          "resume",
          request.threadId,
          "--json",
          "--skip-git-repo-check",
          "--output-schema",
          request.schemaPath,
          "-o",
          resultPath,
          "-",
        ]
      : [
          "exec",
          "--json",
          "--skip-git-repo-check",
          "--sandbox",
          "workspace-write",
          "--approve-for-me",
          "--output-schema",
          request.schemaPath,
          "-o",
          resultPath,
          "-",
        ];

    const events = createWriteStream(eventsPath, { flags: "a" });
    const stderr = createWriteStream(stderrPath, { flags: "a" });
    const child = spawn("codex", args, {
      cwd: request.projectRoot,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let threadId = request.threadId ?? "";
    let stdoutBuffer = "";

    child.stdout.on("data", (chunk: Buffer) => {
      events.write(chunk);
      stdoutBuffer += chunk.toString("utf8");
      const lines = stdoutBuffer.split("\n");
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const discovered = extractThreadId(line);
        if (discovered) threadId = discovered;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.write(chunk));

    const exitResult = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code, signal) => resolve({ code, signal }));
      },
    );

    if (stdoutBuffer.trim()) {
      const discovered = extractThreadId(stdoutBuffer);
      if (discovered) threadId = discovered;
    }

    await Promise.all([
      new Promise<void>((resolve) => events.end(resolve)),
      new Promise<void>((resolve) => stderr.end(resolve)),
    ]);

    if (exitResult.code !== 0) {
      const stderrTail = await readTail(stderrPath);
      throw new Error(
        `codex exec failed for node "${request.nodeId}" (${exitResult.code ?? exitResult.signal}): ${stderrTail}`,
      );
    }
    if (!threadId) throw new Error(`Could not discover Codex thread id for node "${request.nodeId}"`);

    const resultText = await readFile(resultPath, "utf8");
    const result = nodeResultSchema.parse(JSON.parse(resultText));
    return { result, threadId };
  }
}

function extractThreadId(line: string): string | undefined {
  if (!line.trim()) return undefined;
  try {
    const event = JSON.parse(line) as {
      type?: string;
      thread_id?: string;
      thread?: { id?: string };
    };
    if (event.type === "thread.started") {
      return event.thread_id ?? event.thread?.id;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function readTail(filePath: string, maxBytes = 6000): Promise<string> {
  try {
    const size = (await stat(filePath)).size;
    const content = await readFile(filePath);
    return content.subarray(Math.max(0, size - maxBytes)).toString("utf8").trim();
  } catch {
    return "(no stderr captured)";
  }
}
