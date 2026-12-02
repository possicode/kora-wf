import { readFile } from "node:fs/promises";
import { BoardError, messageOf } from "../errors.js";
import { isRecord, optionalString, requiredString } from "../json.js";
import type {
  ArtifactRecord,
  Interaction,
  JsonValue,
  Step,
  StepStatus,
} from "../types.js";

/**
 * run.json 的读取与校验。engine 修改 run.json 结构时会提升 schema 版本号，
 * board 必须同步修改并更新 SUPPORTED_RUN_SCHEMA。
 */
export const SUPPORTED_RUN_SCHEMA = 3;

const STEP_STATUSES: readonly StepStatus[] = ["running", "waiting", "completed", "failed"];

export interface RunState {
  run_id: string;
  workflow_id: string;
  workspace_root: string;
  params: Record<string, JsonValue>;
  created_at: string;
  steps: Step[];
}

export async function readState(file: string): Promise<RunState> {
  let document: unknown;
  try {
    document = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new BoardError("run_invalid", `${file}: ${messageOf(error)}`);
  }
  return parseState(document, file);
}

function parseState(document: unknown, origin: string): RunState {
  const fail = (message: string): never => {
    throw new BoardError("run_invalid", `${origin}: ${message}`);
  };
  if (!isRecord(document)) return fail("run state must be an object");
  if (document.schema !== SUPPORTED_RUN_SCHEMA) {
    throw new BoardError(
      "run_unsupported",
      `${origin}: run schema ${String(document.schema)} is not supported by this board (expects ${SUPPORTED_RUN_SCHEMA}); upgrade kora-wf`,
    );
  }
  if (!Array.isArray(document.steps)) return fail(`"steps" must be an array`);
  if (!isRecord(document.params)) return fail(`"params" must be an object`);
  return {
    run_id: requiredString(document, "run_id", fail),
    workflow_id: requiredString(document, "workflow_id", fail),
    workspace_root: requiredString(document, "workspace_root", fail),
    params: document.params as Record<string, JsonValue>,
    created_at: requiredString(document, "created_at", fail),
    steps: document.steps.map((step: unknown, index) =>
      parseStep(step, (message) => fail(`steps[${index}]: ${message}`)),
    ),
  };
}

function parseStep(value: unknown, fail: (message: string) => never): Step {
  if (!isRecord(value)) return fail("step must be an object");
  if (typeof value.seq !== "number") return fail(`"seq" must be a number`);
  const status = value.status;
  if (!STEP_STATUSES.includes(status as StepStatus)) return fail(`invalid status`);
  if (!Array.isArray(value.interactions)) return fail(`"interactions" must be an array`);

  const step: Step = {
    seq: value.seq,
    node: requiredString(value, "node", fail),
    status: status as StepStatus,
    started_at: requiredString(value, "started_at", fail),
    interactions: value.interactions.map((item: unknown) => parseInteraction(item, fail)),
  };
  const finishedAt = optionalString(value, "finished_at", fail);
  if (finishedAt !== undefined) step.finished_at = finishedAt;
  const branch = optionalString(value, "branch", fail);
  if (branch !== undefined) step.branch = branch;
  const error = optionalString(value, "error", fail);
  if (error !== undefined) step.error = error;
  if (typeof value.superseded_by === "number") step.superseded_by = value.superseded_by;
  if (value.outputs !== undefined) step.outputs = parseArtifacts(value.outputs, fail);
  return step;
}

function parseInteraction(value: unknown, fail: (message: string) => never): Interaction {
  if (!isRecord(value) || typeof value.question !== "string") {
    return fail("interaction must have a question");
  }
  const answer = optionalString(value, "answer", fail);
  return answer === undefined ? { question: value.question } : { question: value.question, answer };
}

function parseArtifacts(
  value: unknown,
  fail: (message: string) => never,
): Record<string, ArtifactRecord> {
  if (!isRecord(value)) return fail(`"outputs" must be an object`);
  const artifacts: Record<string, ArtifactRecord> = {};
  for (const [name, record] of Object.entries(value)) {
    if (!isRecord(record)) return fail(`output "${name}" must be an object`);
    artifacts[name] = {
      path: requiredString(record, "path", fail),
      type: record.type === "directory" ? "directory" : "file",
    };
  }
  return artifacts;
}
