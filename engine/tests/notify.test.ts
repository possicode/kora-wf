import { once } from "node:events";
import { type IncomingMessage, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli/main.js";
import { BRANCH, createRoot, envFor } from "./fixture.js";

vi.mock("../src/cli/notify.js", () => ({ notifyBoard: vi.fn(async () => undefined) }));
const { notifyBoard } = await import("../src/cli/notify.js");
const { notifyBoard: realNotifyBoard } =
  await vi.importActual<typeof import("../src/cli/notify.js")>("../src/cli/notify.js");

let stdout = "";

beforeEach(() => {
  stdout = "";
  vi.mocked(notifyBoard).mockClear();
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function cli(root: string, ...args: string[]) {
  stdout = "";
  const code = await main(args, envFor(root));
  return { code, output: JSON.parse(stdout) as Record<string, unknown> };
}

describe("board notification from cli", () => {
  it("notifies after successful write commands only", async () => {
    const root = await createRoot({ branch: BRANCH });

    const started = await cli(root, "start", "branch");
    const runId = started.output.run_id as string;
    expect(vi.mocked(notifyBoard).mock.calls).toEqual([[root, runId]]);

    await cli(root, "continue", runId);
    await cli(root, "choose");
    expect(notifyBoard).toHaveBeenCalledTimes(1);

    await cli(root, "retry", runId, "--node", "decide");
    expect(notifyBoard).toHaveBeenCalledTimes(2);

    const failed = await cli(root, "retry", runId, "--node", "missing");
    expect(failed.code).toBe(1);
    expect(notifyBoard).toHaveBeenCalledTimes(2);
  });
});

describe("notifyBoard", () => {
  it("posts the workspace root and run id", async () => {
    const received: Array<{ url: string | undefined; body: unknown }> = [];
    const server = createServer(async (req: IncomingMessage, res) => {
      let body = "";
      for await (const chunk of req) body += String(chunk);
      received.push({ url: req.url, body: JSON.parse(body) });
      res.writeHead(204).end();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    try {
      await realNotifyBoard("/ws", "run-1", port);
    } finally {
      server.close();
    }
    expect(received).toEqual([
      { url: "/api/notify", body: { workspace_root: "/ws", run_id: "run-1" } },
    ]);
  });

  it("resolves when no board is listening", async () => {
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    server.close();
    await once(server, "close");

    await expect(realNotifyBoard("/ws", "run-1", port)).resolves.toBeUndefined();
  });
});

