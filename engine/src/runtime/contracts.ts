export interface StartOptions {
  workspaceRoot: string;
  skillRoot: string;
  workflowName: string;
  params?: Record<string, unknown>;
}

export interface RunOptions {
  workspaceRoot: string;
  skillRoot: string;
  runId: string;
}

export interface AdvanceOptions extends RunOptions {
  status: string;
  error?: string | undefined;
  question?: string | undefined;
  node?: string | undefined;
  revision?: number | undefined;
  branch?: string | undefined;
}

export interface RerunOptions extends RunOptions {
  node: string;
}
