import { type NodeReport, ReportStatus, reportStatuses } from "../protocol/commands.ts";
import { EngineError, ErrorCode } from "../protocol/errors.ts";
import type { JsonObject } from "../protocol/json.ts";

/**
 * 命令行字段 → 协议输入。原则：只校验需要的字段，其余传了也忽略；
 * 需要的字段本身的正确性（缺失、空值、重复）严格校验。
 */

/** `key=value` 列表；值保持字符串，由参数声明决定类型。 */
export function parseParams(tokens: readonly string[]): JsonObject {
  const params = new Map<string, string>();
  for (const token of tokens) {
    const separator = token.indexOf("=");
    if (separator <= 0) throw invalid(`Invalid parameter "${token}"; use key=value`);
    const key = token.slice(0, separator);
    if (params.has(key)) throw invalid(`Duplicate parameter: ${key}`);
    params.set(key, token.slice(separator + 1));
  }
  return Object.fromEntries(params);
}

/** CLI 收到的原始上报字段。 */
export interface RawNodeReport {
  status?: string | undefined;
  branch?: string | undefined;
  question?: string | undefined;
  error?: string | undefined;
}

/** 按状态分别取值：每种状态只校验自己需要的字段。 */
export function parseNodeReport(raw: RawNodeReport): NodeReport {
  switch (raw.status) {
    case ReportStatus.COMPLETED: {
      const branch = optionalText(raw.branch);
      return branch === undefined
        ? { status: ReportStatus.COMPLETED }
        : { status: ReportStatus.COMPLETED, branch };
    }
    case ReportStatus.WAITING:
      return {
        status: ReportStatus.WAITING,
        question: requiredText(raw.question, `Cannot report "waiting" without --question`),
      };
    case ReportStatus.FAILED:
      return {
        status: ReportStatus.FAILED,
        error: requiredText(raw.error, `Cannot report "failed" without --error`),
      };
    default:
      throw invalid(
        `Invalid report status "${raw.status ?? ""}"; use one of ${reportStatuses.join(", ")}`,
      );
  }
}

export function parseAnswer(text: string | undefined): string {
  return requiredText(text, "Answer must not be empty");
}

/** 去掉首尾空白；空串视为未传。 */
export function optionalText(value: string | undefined): string | undefined {
  const text = value?.trim();
  return text ? text : undefined;
}

function requiredText(value: string | undefined, message: string): string {
  const text = optionalText(value);
  if (text === undefined) throw invalid(message);
  return text;
}

function invalid(message: string): EngineError {
  return new EngineError(ErrorCode.INVALID_INPUT, message);
}
