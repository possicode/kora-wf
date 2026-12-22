import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareBundleSource } from "../src/install/bundle-source.ts";
import { registerInstallCommand } from "../src/commands/install.ts";
import { loadBundle } from "../src/install/installer.ts";

const temporaryRoots: string[] = [];
const originalCwd = process.cwd();

afterEach(async () => {
  process.chdir(originalCwd);
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("prepareBundleSource", () => {
  it("extracts a local zip bundle and cleans up the temporary directory", async () => {
    const archive = createZip([
      { name: "workflow.yaml", content: workflow("weekly-report", "kw-weekly-report-writer") },
      { name: "skills/", compress: false },
      { name: "skills/kw-weekly-report-writer/", compress: false },
      { name: "skills/kw-weekly-report-writer/SKILL.md", content: NEW_SKILL },
      { name: "skills/kw-weekly-report-writer/notes.md", content: "notes", compress: false },
      { name: "__MACOSX/._workflow.yaml", content: "macos" },
      { name: ".DS_Store", content: "macos" },
      { name: "._workflow.yaml", content: "macos" },
    ]);
    const zipPath = await writeArchive(archive);
    const target = await createTarget();

    const source = await prepareBundleSource(zipPath);
    try {
      expect(source.label).toBe(zipPath);
      expect(source.root).not.toBe(zipPath);
      expect(
        await readFile(
          path.join(source.root, "skills", "kw-weekly-report-writer", "notes.md"),
          "utf8",
        ),
      ).toBe("notes");
      expect(existsSync(path.join(source.root, ".DS_Store"))).toBe(false);
      expect(existsSync(path.join(source.root, "._workflow.yaml"))).toBe(false);
      expect(existsSync(path.join(source.root, "__MACOSX"))).toBe(false);
      await expect(loadBundle(source.root, target)).resolves.toMatchObject({
        workflowId: "weekly-report",
        skills: ["kw-weekly-report-writer"],
      });
    } finally {
      await source.cleanup();
    }
    expect(existsSync(source.root)).toBe(false);
  });

  it("accepts a zip whose bundle sits inside a single top-level directory", async () => {
    const archive = createZip([
      { name: "weekly-bundle/workflow.yaml", content: workflow("weekly-report", "kw-weekly-report-writer") },
      { name: "weekly-bundle/skills/kw-weekly-report-writer/SKILL.md", content: NEW_SKILL },
    ]);
    const zipPath = await writeArchive(archive);
    const target = await createTarget();

    const source = await prepareBundleSource(zipPath);
    const temporaryRoot = path.dirname(source.root);
    try {
      expect(path.basename(source.root)).toBe("weekly-bundle");
      await expect(loadBundle(source.root, target)).resolves.toMatchObject({
        workflowId: "weekly-report",
      });
    } finally {
      await source.cleanup();
    }
    expect(existsSync(temporaryRoot)).toBe(false);
  });

  it("rejects invalid local sources and unsafe zip entries", async () => {
    const root = await createTemporaryRoot("invalid");
    const garbageZip = path.join(root, "garbage.zip");
    await writeFile(garbageZip, "not a zip", "utf8");
    const textFile = path.join(root, "bundle.txt");
    await writeFile(textFile, "text", "utf8");
    const noWorkflowZip = await writeArchive(createZip([{ name: "skills/a/SKILL.md", content: "x" }]));
    const slipName = `zip-slip-${randomUUID()}.txt`;
    const slipZip = await writeArchive(
      createZip([{ name: `../${slipName}`, content: "escaped" }]),
    );
    const symlinkZip = await writeArchive(
      createZip([
        {
          name: "workflow.yaml",
          content: workflow("weekly-report", "kw-weekly-report-writer"),
          externalAttributes: (0o120777 << 16) >>> 0,
        },
      ]),
    );

    await expect(prepareBundleSource(garbageZip)).rejects.toThrow(/不是有效的 zip 文件/);
    await expect(prepareBundleSource(textFile)).rejects.toThrow(
      /必须是 \.zip 文件或 http\(s\) zip 链接/,
    );
    await expect(prepareBundleSource(root)).rejects.toThrow(
      /不支持的 bundle 来源：.*先执行 kora-wf pack/,
    );
    await expect(prepareBundleSource(noWorkflowZip)).rejects.toThrow(
      /zip 中未找到 workflow\.yaml/,
    );
    await expect(prepareBundleSource(slipZip)).rejects.toThrow(/路径越界/);
    expect(existsSync(path.join(os.tmpdir(), slipName))).toBe(false);
    await expect(prepareBundleSource(symlinkZip)).rejects.toThrow(/符号链接/);

    const missing = path.join(root, "missing");
    const source = await prepareBundleSource(missing);
    expect(source.root).toBe(missing);
    await source.cleanup();
  });

  it("downloads and extracts a zip bundle from an http link", async () => {
    const archive = createZip([
      { name: "workflow.yaml", content: workflow("weekly-report", "kw-weekly-report-writer") },
      { name: "skills/kw-weekly-report-writer/SKILL.md", content: NEW_SKILL },
    ]);
    const target = await createTarget();

    await withServer(
      (request, response) => {
        const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
        if (pathname === "/bundle.zip") {
          response.writeHead(200, { "content-type": "application/zip" });
          response.end(archive);
          return;
        }
        if (pathname === "/redirect") {
          response.writeHead(302, { location: "/bundle.zip" });
          response.end();
          return;
        }
        response.writeHead(404);
        response.end();
      },
      async (baseUrl) => {
        const url = `${baseUrl}/bundle.zip?token=abc`;
        const source = await prepareBundleSource(url);
        try {
          expect(source.label).toBe(url);
          await expect(loadBundle(source.root, target)).resolves.toMatchObject({
            workflowId: "weekly-report",
            skills: ["kw-weekly-report-writer"],
          });
        } finally {
          await source.cleanup();
        }
        expect(existsSync(source.root)).toBe(false);

        const redirected = await prepareBundleSource(`${baseUrl}/redirect`);
        try {
          await expect(loadBundle(redirected.root, target)).resolves.toMatchObject({
            workflowId: "weekly-report",
          });
        } finally {
          await redirected.cleanup();
        }

        await expect(prepareBundleSource(`${baseUrl}/missing.zip`)).rejects.toThrow(
          /下载 zip 失败：.*HTTP 404/,
        );
      },
    );
  });

  it("rejects a non-zip http response", async () => {
    await withServer(
      (_request, response) => {
        response.writeHead(200, { "content-type": "text/plain" });
        response.end("hello");
      },
      async (baseUrl) => {
        await expect(prepareBundleSource(`${baseUrl}/bundle.zip`)).rejects.toThrow(
          /不是有效的 zip 文件/,
        );
      },
    );
  });
});

describe("install --from zip", () => {
  it("installs a local zip bundle and reports metadata", async () => {
    const archive = createZip([
      { name: "bundle/workflow.yaml", content: workflow("weekly-report", "kw-weekly-report-writer") },
      { name: "bundle/skills/kw-weekly-report-writer/SKILL.md", content: NEW_SKILL },
    ]);
    const zipPath = await writeArchive(archive);
    const target = await createTarget();

    const stdout = await runInstall(zipPath, target, ["--json"]);

    expect(process.exitCode).toBeUndefined();
    expect(JSON.parse(stdout)).toMatchObject({
      status: "succeeded",
      scope: "project",
      source: "bundle",
      workflow_id: "weekly-report",
      skills: ["kw-weekly-report-writer"],
    });
    expect(
      await readFile(
        path.join(target, ".agents", "skills", "kw-weekly-report-writer", "SKILL.md"),
        "utf8",
      ),
    ).toBe(NEW_SKILL);
  });

  it("installs a zip bundle from an http link", async () => {
    const archive = createZip([
      { name: "workflow.yaml", content: workflow("weekly-report", "kw-weekly-report-writer") },
      { name: "skills/kw-weekly-report-writer/SKILL.md", content: NEW_SKILL },
    ]);
    const target = await createTarget();

    await withServer(
      (_request, response) => {
        response.writeHead(200, { "content-type": "application/zip" });
        response.end(archive);
      },
      async (baseUrl) => {
        const stdout = await runInstall(`${baseUrl}/bundle.zip`, target, ["--json"]);
        expect(process.exitCode).toBeUndefined();
        expect(JSON.parse(stdout)).toMatchObject({
          status: "succeeded",
          source: "bundle",
          workflow_id: "weekly-report",
        });
      },
    );
    expect(
      existsSync(
        path.join(target, ".agents", "skills", "kora-wf", "assets", "workflows", "weekly-report.yaml"),
      ),
    ).toBe(true);
  });
});

interface ZipEntryInput {
  name: string;
  content?: string | Buffer;
  compress?: boolean;
  externalAttributes?: number;
}

function createZip(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data =
      entry.content === undefined
        ? Buffer.alloc(0)
        : Buffer.isBuffer(entry.content)
          ? entry.content
          : Buffer.from(entry.content, "utf8");
    const compress = entry.compress ?? !entry.name.endsWith("/");
    const compressed = compress ? deflateRawSync(data) : data;
    const method = compress ? 8 : 0;
    const checksum = crc32(data) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(entry.externalAttributes ?? 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += 30 + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, eocd]);
}

async function writeArchive(archive: Buffer): Promise<string> {
  const root = await createTemporaryRoot("archive");
  const file = path.join(root, "bundle.zip");
  await writeFile(file, archive);
  return file;
}

async function withServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function runInstall(from: string, target: string, args: string[]): Promise<string> {
  process.chdir(target);
  let stdout = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const program = new Command();
  registerInstallCommand(program, { sourceRoot: path.join(target, "unused") });
  await program.parseAsync([
    "node",
    "kora-wf",
    "install",
    "--from",
    from,
    "--scope",
    "project",
    ...args,
  ]);
  return stdout;
}

async function createTarget(skills: Record<string, string> = {}): Promise<string> {
  const root = await createTemporaryRoot("target");
  const kora = path.join(root, ".agents", "skills", "kora-wf");
  await mkdir(kora, { recursive: true });
  await writeFile(path.join(kora, "SKILL.md"), "kora", "utf8");
  for (const [skill, content] of Object.entries(skills)) {
    const skillRoot = path.join(root, ".agents", "skills", skill);
    await mkdir(skillRoot, { recursive: true });
    await writeFile(path.join(skillRoot, "SKILL.md"), content, "utf8");
  }
  return root;
}

function workflow(id: string, skill: string): string {
  return `id: ${id}\nnodes:\n  - id: only\n    skill: ${skill}\n`;
}

function skillDoc(name: string): string {
  return [
    "---",
    `name: ${name}`,
    "description: test skill",
    "---",
    "",
    "## 输入与输出",
    "",
    "### 输入",
    "",
    "### 输出",
    "",
    "## 节点结果判定",
    "",
    "- `completed`：完成。",
    "",
  ].join("\n");
}

const NEW_SKILL = skillDoc("kw-weekly-report-writer");

async function createTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), `workflow-${prefix}-`));
  temporaryRoots.push(root);
  return root;
}
