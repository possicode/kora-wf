import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { runChecks } from "../src/definition/check.ts";
import { parseWorkflow } from "../src/definition/inspect.ts";
import {
  inspectSkillDoc,
  reservedNames,
  skillDocs,
  skillNamePattern,
} from "../src/validation/conventions/index.ts";
import { skillDoc } from "./fixture.ts";

function parse(yaml: string) {
  return parseWorkflow(YAML.parse(yaml), "test.yaml", []);
}

const codes = (yaml: string, checks: Parameters<typeof runChecks>[1]) =>
  runChecks(parse(yaml), checks).map((diagnostic) => diagnostic.code);

const NODE = `
id: sample
nodes:
  - id: write
    skill: kw-writer
    branch: { done: $end, again: write }
    max_visits: 2
    inputs:
      topic: x
    outputs:
      draft: { path: out/draft.md }
`;

describe("naming conventions", () => {
  it("requires kw- skill names and leaves the driver name to reservedNames", () => {
    const yaml = `id: w\nnodes:\n  - id: a\n    skill: writer\n    next: b\n  - id: b\n    skill: kora-wf\n`;
    expect(codes(yaml, [skillNamePattern])).toEqual(["invalid_skill_name"]);
    expect(codes(yaml, [reservedNames])).toEqual(["reserved_skill_name"]);
  });

  it("binds every skill name to its workflow id", () => {
    const mismatched = `id: w\nnodes:\n  - id: a\n    skill: kw-other-writer\n`;
    const matched = `id: w\nnodes:\n  - id: a\n    skill: kw-w-writer\n`;
    expect(codes(mismatched, [skillNamePattern])).toEqual(["invalid_skill_name"]);
    expect(codes(matched, [skillNamePattern])).toEqual([]);
  });

  it("rejects reserved skills and reserved external skills", () => {
    const yaml = `id: orchestrate\nnodes:\n  - id: a\n    skill: kw-orchestrate-intake\n`;
    expect(runChecks(parse(yaml), [reservedNames])).toEqual([
      expect.objectContaining({ code: "reserved_workflow_id", path: "id" }),
      expect.objectContaining({ code: "reserved_skill_name", node_id: "a", path: "nodes[0].skill" }),
    ]);
    const external = `id: w\nnodes:\n  - id: a\n    skill: kw-w-writer\n    skill_dependencies: [kora-wf]\n`;
    expect(runChecks(parse(external), [reservedNames])).toEqual([
      expect.objectContaining({
        code: "reserved_skill_name",
        node_id: "a",
        path: "nodes[0].skill_dependencies[0]",
      }),
    ]);
    for (const skill of ["kw-orchestrate-install", "kw-orchestrate-debug"]) {
      const reserved = `id: w\nnodes:\n  - id: a\n    skill: ${skill}\n`;
      expect(codes(reserved, [reservedNames])).toEqual(["reserved_skill_name"]);
    }
  });

  it("keeps external skills outside node skill naming rules", () => {
    const yaml = `id: w\nnodes:\n  - id: a\n    skill: kw-w-writer\n    skill_dependencies: [antv-g2-chart]\n`;
    expect(codes(yaml, [skillNamePattern])).toEqual([]);
    expect(codes(yaml, [reservedNames])).toEqual([]);
  });
});

describe("skill doc contract", () => {
  const expectation = {
    name: "kw-writer",
    inputs: ["topic"],
    outputs: ["draft"],
    outputPaths: ["out/draft.md"],
    branches: ["done", "again"],
  };
  const valid = skillDoc("kw-writer", { io: ["topic", "draft"], branches: ["done", "again"] });
  const issueCodes = (text: string) => inspectSkillDoc(text, expectation).map((issue) => issue.code);

  it("accepts a document that follows the template", () => {
    expect(inspectSkillDoc(valid, expectation)).toEqual([]);
    expect(inspectSkillDoc(valid.replaceAll("\n", "\r\n"), expectation)).toEqual([]);
  });

  it("reports each broken rule with a stable code", () => {
    expect(issueCodes("no frontmatter")).toEqual(
      expect.arrayContaining(["skill_doc_frontmatter", "skill_doc_missing_section"]),
    );
    expect(issueCodes(valid.replace("name: kw-writer", "name: other"))).toEqual(["skill_doc_name_mismatch"]);
    expect(issueCodes(valid.replace("### 输出", "### 产物"))).toEqual(["skill_doc_io_layout"]);
    expect(issueCodes(valid.replace("- `topic`", "- topic"))).toEqual(["skill_doc_missing_io"]);
    expect(issueCodes(`${valid}\n写入 out/draft.md`)).toEqual(["skill_doc_output_path"]);
    expect(issueCodes(valid.replace("`completed`", "完成"))).toEqual(["skill_doc_missing_completed"]);
    expect(issueCodes(`${valid}\n- \`skipped\`：跳过。`)).toEqual(["skill_doc_unknown_status"]);
    expect(issueCodes(valid.replace(" `again`", ""))).toEqual(["skill_doc_missing_branch"]);
    expect(issueCodes(`${valid}\n读取 context.yaml`)).toEqual(["skill_doc_protocol_term"]);
  });

  it("checks only the skills readSkill returns", () => {
    expect(codes(NODE, [skillDocs(() => undefined)])).toEqual([]);
    expect(codes(NODE, [skillDocs(() => "broken")])).toContain("skill_doc_missing_section");
    expect(runChecks(parse(NODE), [skillDocs(() => valid)])).toEqual([]);
  });

  it("requires the adapter skill to reference declared external skills", () => {
    const withExternal = {
      ...expectation,
      externals: ["antv-g2-chart"],
    };
    expect(inspectSkillDoc(valid, withExternal)).toEqual([
      expect.objectContaining({ code: "skill_doc_missing_external" }),
    ]);
    expect(inspectSkillDoc(`${valid}\n调用 \`antv-g2-chart\`。\n`, withExternal)).toEqual([]);
  });
});
