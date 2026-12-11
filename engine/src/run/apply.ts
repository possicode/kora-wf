import type { JsonObject } from "../protocol/json.ts";
import { type RunEvent, RunEventType } from "./events.ts";
import { headStep } from "./query.ts";
import { RUN_SCHEMA_VERSION, type RunState, type Step, StepStatus } from "./schema.ts";

/**
 * 时间线的唯一修改方式：applyEvent(state, event) → 新状态。纯函数，不修改入参。
 */

export interface NewRun {
  runId: string;
  title: string;
  workflowId: string;
  workspaceRoot: string;
  params: JsonObject;
  at: string;
}

export function initialState(run: NewRun): RunState {
  return {
    schema: RUN_SCHEMA_VERSION,
    run_id: run.runId,
    title: run.title,
    workflow_id: run.workflowId,
    workspace_root: run.workspaceRoot,
    params: run.params,
    created_at: run.at,
    steps: [],
  };
}

export function applyEvents(state: RunState, events: readonly RunEvent[]): RunState {
  return events.reduce(applyEvent, state);
}

export function applyEvent(state: RunState, event: RunEvent): RunState {
  switch (event.type) {
    case RunEventType.STEP_STARTED:
      return appendStep(state, {
        seq: nextSeq(state),
        node: event.node,
        status: StepStatus.RUNNING,
        started_at: event.at,
        interactions: [],
      });

    case RunEventType.STEP_REJECTED:
      return appendStep(state, {
        seq: nextSeq(state),
        node: event.node,
        status: StepStatus.FAILED,
        started_at: event.at,
        finished_at: event.at,
        interactions: [],
        error: event.error,
      });

    case RunEventType.STEP_WAITING:
      return updateHead(state, (step) => ({
        ...step,
        status: StepStatus.WAITING,
        outputs: event.outputs,
        interactions: [...step.interactions, { question: event.question }],
      }));

    case RunEventType.STEP_ANSWERED:
      return updateHead(state, (step) => ({
        ...step,
        status: StepStatus.RUNNING,
        interactions: step.interactions.map((item, index) =>
          index === step.interactions.length - 1 ? { ...item, answer: event.answer } : item,
        ),
      }));

    case RunEventType.STEP_COMPLETED:
      return updateHead(state, (step) => ({
        ...step,
        status: StepStatus.COMPLETED,
        finished_at: event.at,
        outputs: event.outputs,
        ...(event.branch !== undefined ? { branch: event.branch } : {}),
      }));

    case RunEventType.STEP_FAILED:
      return updateHead(state, (step) => ({
        ...step,
        status: StepStatus.FAILED,
        finished_at: event.at,
        outputs: event.outputs,
        error: event.error,
      }));

    case RunEventType.REWOUND: {
      const supersededBy = nextSeq(state);
      return {
        ...state,
        steps: state.steps.map((step) =>
          step.seq >= event.fromSeq && step.superseded_by === undefined
            ? { ...step, superseded_by: supersededBy }
            : step,
        ),
      };
    }
  }
}

function nextSeq(state: RunState): number {
  return state.steps.length + 1;
}

function appendStep(state: RunState, step: Step): RunState {
  return { ...state, steps: [...state.steps, step] };
}

function updateHead(state: RunState, update: (step: Step) => Step): RunState {
  const { seq } = headStep(state);
  return {
    ...state,
    steps: state.steps.map((step) => (step.seq === seq ? update(step) : step)),
  };
}
