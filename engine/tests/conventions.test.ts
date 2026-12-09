import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { runChecks } from "../src/definition/checks/index.ts";
import { parseWorkflow } from "../src/definition/source.ts";
import {
  authoringChecks,
  inspectSkillDoc,
  reservedNames,
  skillDocs,
  skillNamePattern,
} from "../src/conventions/index.ts";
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

  it("rejects reserved workflow ids and reserved skills", () => {
    const yaml = `id: create-workflow\nnodes:\n  - id: a\n    skill: kw-create-intake\n`;
    expect(runChecks(parse(yaml), [reservedNames])).toEqual([
      expect.objectContaining({ code: "reserved_workflow_id", path: "id" }),
      expect.objectContaining({ code: "reserved_skill_name", node_id: "a", path: "nodes[0].skill" }),
    ]);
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
});

describe("authoringChecks", () => {
  it("adds naming and doc rules on top of startChecks", () => {
    const yaml = `id: create-workflow\nnodes:\n  - id: a\n    skill: writer\n`;
    const doc = skillDoc("kw-writer", { io: ["topic", "draft"], branches: ["done", "again"] });
    expect(codes(yaml, authoringChecks())).toEqual(["invalid_skill_name", "reserved_workflow_id"]);
    expect(codes(NODE, authoringChecks({ skillExists: () => false }))).toEqual(["missing_skill"]);
    expect(codes(NODE, authoringChecks({ readSkill: () => doc }))).toEqual([]);
  });

  it("does not run conventions when the graph is broken", () => {
    const yaml = `id: w\nnodes:\n  - id: a\n    skill: writer\n    next: ghost\n`;
    expect(codes(yaml, authoringChecks())).toEqual(["unknown_target"]);
  });
});
