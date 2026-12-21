import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { packBundle } from "../src/bundle/pack.ts";
import { registerPackCommand } from "../src/commands/pack.ts";
import { extractZip } from "../src/shared/zip.ts";

const temporaryRoots: string[] = [];
const originalCwd = process.cwd();
let stdout = "";
let stderr = "";

afterEach(async () => {
  process.chdir(originalCwd);
  process.exitCode = undefined;
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

function workflowYaml(uses: readonly string[] = []): string {
  return [
    "id: valid",
    "nodes:",
    "  - id: only",
    "    skill: kw-valid-worker",
    ...(uses.length > 0 ? [`    uses: [${uses.join(", ")}]`] : []),
    "",
  ].join("\n");
}

/** 满足节点技能文档契约的最小 SKILL.md（节点无输入输出、无分支）。 */
function skillDoc(name: string, externals: readonly string[] = []): string {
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
    ...externals.map((external) => `- \`${external}\`：外部技能。`),
    "",
    "## 节点结果判定",
    "",
    "- `completed`：完成。",
    "",
  ].join("\n");
}

async function createBundle({
  uses = [],
  externalSkills = {},
}: {
  uses?: readonly string[];
  externalSkills?: Record<string, Record<string, string>>;
} = {}): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "workflow-pack-"));
  temporaryRoots.push(root);
  const bundle = path.join(root, "bundle");
  const skillRoot = path.join(bundle, "skills", "kw-valid-worker");
  await mkdir(path.join(skillRoot, "templates"), { recursive: true });
  await writeFile(path.join(bundle, "workflow.yaml"), workflowYaml(uses), "utf8");
  await writeFile(path.join(skillRoot, "SKILL.md"), skillDoc("kw-valid-worker", uses), "utf8");
  await writeFile(path.join(skillRoot, "templates", "SKILL.md"), "# 模板\n", "utf8");
  for (const [skill, files] of Object.entries(externalSkills)) {
    const externalRoot = path.join(bundle, "external", skill);
    await mkdir(externalRoot, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(externalRoot, name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content, "utf8");
    }
  }
  await writeFile(path.join(bundle, "README.md"), "不属于 bundle\n", "utf8");
  return bundle;
}

async function runCli(...args: string[]) {
  stdout = "";
  stderr = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  process.exitCode = undefined;

  const program = new Command();
  registerPackCommand(program);
  await program.parseAsync(["node", "kora-wf", "pack", ...args]);

  return { code: process.exitCode ?? 0, stdout, stderr };
}

describe("packBundle", () => {
  it("packs workflow.yaml and skills into a readable zip", async () => {
    const bundle = await createBundle();
    const output = path.join(path.dirname(bundle), "valid.zip");

    const result = await packBundle({ bundleRoot: bundle, output });

    expect(result.workflowId).toBe("valid");
    expect(result.skills).toEqual(["kw-valid-worker"]);
    expect(result.files).toEqual([      "workflow.yaml",
      "skills/kw-valid-worker/SKILL.md",
      "skills/kw-valid-worker/templates/SKILL.md",
    ]);

    const extracted = path.join(path.dirname(bundle), "extracted");
    await extractZip(await readFile(output), extracted);
    expect(await readFile(path.join(extracted, "workflow.yaml"), "utf8")).toBe(workflowYaml());
    expect(
      await readFile(path.join(extracted, "skills/kw-valid-worker/templates/SKILL.md"), "utf8"),
    ).toBe("# 模板\n");
    expect(existsSync(path.join(extracted, "README.md"))).toBe(false);
  });

  it("produces the same bytes for the same bundle", async () => {
    const bundle = await createBundle();
    const first = path.join(path.dirname(bundle), "first.zip");
    const second = path.join(path.dirname(bundle), "second.zip");

    await packBundle({ bundleRoot: bundle, output: first });
    await packBundle({ bundleRoot: bundle, output: second });

    expect((await readFile(first)).equals(await readFile(second))).toBe(true);
  });

  it("defaults the output to <workflow id>.zip in the current directory", async () => {
    const bundle = await createBundle();
    process.chdir(path.dirname(bundle));

    const result = await packBundle({ bundleRoot: bundle });

    expect(result.output).toBe(path.join(process.cwd(), "valid.zip"));
    expect(existsSync(result.output)).toBe(true);
  });

  it("refuses to overwrite an existing archive without force", async () => {
    const bundle = await createBundle();
    const output = path.join(path.dirname(bundle), "valid.zip");
    await packBundle({ bundleRoot: bundle, output });

    await expect(packBundle({ bundleRoot: bundle, output })).rejects.toThrow(/输出文件已存在/);
    await expect(packBundle({ bundleRoot: bundle, output, force: true })).resolves.toMatchObject({
      output,
    });
  });

  it("rejects a workflow that references a skill missing from the bundle", async () => {
    const bundle = await createBundle();
    await writeFile(
      path.join(bundle, "workflow.yaml"),
      ["id: valid", "nodes:", "  - id: only", "    skill: kw-valid-ghost", ""].join("\n"),
      "utf8",
    );

    await expect(
      packBundle({ bundleRoot: bundle, output: path.join(path.dirname(bundle), "valid.zip") }),
    ).rejects.toThrow(/workflow\.yaml 无效：.*references missing skill "kw-valid-ghost"/s);
  });

  it("packs external skill snapshots with a generated lock file", async () => {
    const bundle = await createBundle({
      uses: ["antv-g2-chart"],
      externalSkills: {
        "antv-g2-chart": {
          "SKILL.md": "---\nname: antv-g2-chart\n---\n# chart\n",
          "scripts/render.js": "console.log('chart');\n",
        },
      },
    });
    const output = path.join(path.dirname(bundle), "valid.zip");

    const result = await packBundle({ bundleRoot: bundle, output });

    expect(result.skills).toEqual(["kw-valid-worker"]);
    expect(result.externalSkills).toEqual(["antv-g2-chart"]);
    expect(result.files).toEqual([
      "workflow.yaml",
      "skills/kw-valid-worker/SKILL.md",
      "skills/kw-valid-worker/templates/SKILL.md",
      "external/antv-g2-chart/SKILL.md",
      "external/antv-g2-chart/scripts/render.js",
      "external.lock.json",
    ]);

    const extracted = path.join(path.dirname(bundle), "extracted");
    await extractZip(await readFile(output), extracted);
    expect(
      await readFile(path.join(extracted, "external/antv-g2-chart/SKILL.md"), "utf8"),
    ).toContain("antv-g2-chart");
    const lock = JSON.parse(
      await readFile(path.join(extracted, "external.lock.json"), "utf8"),
    ) as { schema_version: number; skills: Record<string, { digest: string }> };
    expect(lock.schema_version).toBe(1);
    expect(lock.skills["antv-g2-chart"]?.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("rejects missing or unused external skill snapshots", async () => {
    const missing = await createBundle({ uses: ["antv-g2-chart"] });
    await expect(
      packBundle({ bundleRoot: missing, output: path.join(path.dirname(missing), "missing.zip") }),
    ).rejects.toThrow(/references missing external skill "antv-g2-chart"/);

    const unused = await createBundle({
      externalSkills: { "antv-g2-chart": { "SKILL.md": "# chart\n" } },
    });
    await expect(
      packBundle({ bundleRoot: unused, output: path.join(path.dirname(unused), "unused.zip") }),
    ).rejects.toThrow(/未被 workflow 使用：antv-g2-chart/);
  });

  it("rejects an output path without the zip extension", async () => {
    const bundle = await createBundle();

    await expect(
      packBundle({ bundleRoot: bundle, output: path.join(path.dirname(bundle), "valid") }),
    ).rejects.toThrow(/输出路径必须以 \.zip 结尾/);
  });

  it("rejects a bundle without workflow.yaml", async () => {
    const bundle = await createBundle();
    await rm(path.join(bundle, "workflow.yaml"));

    await expect(
      packBundle({ bundleRoot: bundle, output: path.join(path.dirname(bundle), "valid.zip") }),
    ).rejects.toThrow(/workflow\.yaml 缺失/);
  });
});

describe("pack command", () => {
  it("reports the archive as json", async () => {
    const bundle = await createBundle();
    const output = path.join(path.dirname(bundle), "valid.zip");

    const { code, stdout: printed } = await runCli(bundle, "--output", output, "--json");

    expect(code).toBe(0);
    expect(JSON.parse(printed)).toMatchObject({
      status: "succeeded",
      bundle,
      output,
      workflow_id: "valid",
      skills: ["kw-valid-worker"],
    });
  });

  it("exits 1 and prints the reason when packing fails", async () => {
    const bundle = await createBundle();
    await rm(path.join(bundle, "workflow.yaml"));

    const { code, stderr: message } = await runCli(bundle);

    expect(code).toBe(1);
    expect(message).toContain("打包失败");
    expect(message).toContain("workflow.yaml 缺失");
  });
});
