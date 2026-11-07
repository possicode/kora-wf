import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type {
  NodeExecutionRequest,
  NodeExecutionResponse,
  NodeRunner,
} from "../src/codex.js";
import { runWorkflow } from "../src/engine.js";
import { loadWorkflow, parseWorkflowParams } from "../src/workflow.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true })));
});

describe("workflow engine", () => {
  it("pauses for both confirmations, resumes, then builds and verifies", async () => {
    const root = await createFixture();
    const runner = new FakeRunner();

    const first = await runWorkflow({
      projectRoot: root,
      workflowName: "test",
      parameterTokens: ["target=./app"],
      runner,
    });
    expect(first.status).toBe("needs_input");
    if (first.status !== "needs_input") throw new Error("Expected input request");
    expect(first.node_id).toBe("requirements");

    const firstReply = path.join(root, "first-reply.txt");
    await writeFile(firstReply, "需求差不多，可以继续", "utf8");
    const second = await runWorkflow({
      projectRoot: root,
      workflowName: "test",
      parameterTokens: [],
      runId: first.run_id,
      replyFile: firstReply,
      runner,
    });
    expect(second.status).toBe("needs_input");
    if (second.status !== "needs_input") throw new Error("Expected input request");
    expect(second.node_id).toBe("solution");

    const secondReply = path.join(root, "second-reply.txt");
    await writeFile(secondReply, "方案通过", "utf8");
    const final = await runWorkflow({
      projectRoot: root,
      workflowName: "test",
      parameterTokens: [],
      runId: first.run_id,
      replyFile: secondReply,
      runner,
    });

    expect(final.status).toBe("succeeded");
    expect(Object.keys(final.outputs)).toEqual([
      "requirements.requirements",
      "requirements.fragments",
      "requirements.open_questions",
      "solution.solution",
      "build.build_report",
      "verify.verification",
    ]);

    const runState = JSON.parse(
      await readFile(
        path.join(root, ".workflow", "runs", first.run_id, "run.json"),
        "utf8",
      ),
    ) as { status: string };
    expect(runState.status).toBe("succeeded");
  });

  it("rejects unknown workflow parameters before starting a run", async () => {
    const root = await createFixture();
    const { workflow } = await loadWorkflow(root, "test");
    expect(() => parseWorkflowParams(workflow, ["unknown=value"])).toThrow(
      "Unknown parameter: unknown",
    );
  });

  it("keeps the verification artifact when acceptance fails", async () => {
    const root = await createFixture();
    const runner = new FakeRunner("failed");

    const first = await runWorkflow({
      projectRoot: root,
      workflowName: "test",
      parameterTokens: [],
      runner,
    });
    if (first.status !== "needs_input") throw new Error("Expected requirements question");

    const firstReply = path.join(root, "first-reply.txt");
    await writeFile(firstReply, "可以继续", "utf8");
    const second = await runWorkflow({
      projectRoot: root,
      workflowName: "test",
      parameterTokens: [],
      runId: first.run_id,
      replyFile: firstReply,
      runner,
    });
    if (second.status !== "needs_input") throw new Error("Expected solution approval");

    const secondReply = path.join(root, "second-reply.txt");
    await writeFile(secondReply, "方案确认通过", "utf8");
    const final = await runWorkflow({
      projectRoot: root,
      workflowName: "test",
      parameterTokens: [],
      runId: first.run_id,
      replyFile: secondReply,
      runner,
    });

    expect(final.status).toBe("failed");
    expect(final.outputs["verify.verification"]).toBeDefined();
  });
});

class FakeRunner implements NodeRunner {
  constructor(private readonly verifyStatus: "succeeded" | "failed" = "succeeded") {}

  async run(request: NodeExecutionRequest): Promise<NodeExecutionResponse> {
    const outputDir = path.join(request.nodeDir, "output");
    await mkdir(outputDir, { recursive: true });
    const resumed = request.prompt.includes("用户对上一轮问题的回答如下");

    if (request.nodeId === "requirements") {
      await mkdir(path.join(outputDir, "fragments"), { recursive: true });
      await writeFile(path.join(outputDir, "requirements.md"), "# Requirements\n", "utf8");
      await writeFile(path.join(outputDir, "fragments", "REQ-001.md"), "# REQ-001\n", "utf8");
      await writeFile(path.join(outputDir, "open-questions.md"), "无\n", "utf8");
      return response(
        request,
        resumed ? "succeeded" : "needs_input",
        resumed ? "Requirements confirmed" : "Need confirmation",
        resumed ? [] : ["需求是否已经差不多？"],
      );
    }

    if (request.nodeId === "solution") {
      await writeFile(path.join(outputDir, "solution.md"), "# Solution\n", "utf8");
      return response(
        request,
        resumed ? "succeeded" : "needs_input",
        resumed ? "Solution approved" : "Need approval",
        resumed ? [] : ["是否确认方案通过？"],
      );
    }

    if (request.nodeId === "build") {
      await writeFile(path.join(outputDir, "build-report.md"), "# Build\n", "utf8");
      return response(request, "succeeded", "Build completed", []);
    }

    await writeFile(path.join(outputDir, "verification.md"), "# Verification\n", "utf8");
    return response(
      request,
      this.verifyStatus,
      this.verifyStatus === "succeeded"
        ? "Verification passed"
        : "Requirement REQ-001 does not match",
      [],
    );
  }
}

function response(
  request: NodeExecutionRequest,
  status: "needs_input" | "succeeded" | "failed",
  summary: string,
  questions: string[],
): NodeExecutionResponse {
  return {
    result: { status, summary, questions },
    threadId: request.threadId ?? `thread-${request.nodeId}`,
  };
}

async function createFixture(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-workflow-"));
  temporaryRoots.push(root);
  await mkdir(path.join(root, "workflows"), { recursive: true });
  const workflowSkillDir = path.join(root, ".agents", "skills", "workflow");
  await mkdir(path.join(workflowSkillDir, "schemas"), { recursive: true });
  await writeFile(
    path.join(workflowSkillDir, "schemas", "node-result.schema.json"),
    JSON.stringify({
      type: "object",
      properties: {
        status: { type: "string" },
        summary: { type: "string" },
        questions: { type: "array", items: { type: "string" } },
      },
      required: ["status", "summary", "questions"],
    }),
    "utf8",
  );

  for (const skill of [
    "webapp-requirements",
    "webapp-solution-review",
    "webapp-build",
    "webapp-verify",
  ]) {
    const skillDir = path.join(root, ".agents", "skills", skill);
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      path.join(skillDir, "SKILL.md"),
      `---
name: ${skill}
description: Fixture skill.
---
`,
      "utf8",
    );
  }

  await writeFile(
    path.join(root, "workflows", "test.yaml"),
    `id: test
params:
  target:
    type: path
    default: ./app
stack:
  framework: Next.js
nodes:
  - id: requirements
    skill: webapp-requirements
    mode: interactive
    inputs:
      target: \${params.target}
    outputs:
      requirements:
        path: requirements.md
        type: file
      fragments:
        path: fragments
        type: directory
      open_questions:
        path: open-questions.md
        type: file
  - id: solution
    skill: webapp-solution-review
    mode: interactive
    needs: [requirements]
    inputs:
      requirements: \${nodes.requirements.outputs.requirements}
    outputs:
      solution:
        path: solution.md
        type: file
  - id: build
    skill: webapp-build
    mode: auto
    needs: [solution]
    inputs:
      solution: \${nodes.solution.outputs.solution}
      stack: \${stack}
    outputs:
      build_report:
        path: build-report.md
        type: file
  - id: verify
    skill: webapp-verify
    mode: auto
    needs: [build]
    inputs:
      build_report: \${nodes.build.outputs.build_report}
    outputs:
      verification:
        path: verification.md
        type: file
`,
    "utf8",
  );

  return root;
}
