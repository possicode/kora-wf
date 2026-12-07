import { type JsonValue, isJsonObject } from "../protocol/json.ts";
import { IDENTIFIER_SOURCE } from "./schema.ts";

/**
 * inputs 中的模板引用 `${...}`。加载期校验与运行时解析共用这里的解析器，
 * 保证「能加载」与「能解析」的判定一致。
 *
 * - `${params.<name>[.<path>...]}`：参数值；
 * - `${nodes.<id>.outputs.<name>}`：上游产物路径；
 * - 末尾加 `?` 表示可选引用，无值时解析为 null，只能作为整串出现。
 */

export type TemplateReference =
  | {
      kind: "param";
      expression: string;
      optional: boolean;
      name: string;
      path: readonly string[];
    }
  | { kind: "output"; expression: string; optional: boolean; node: string; output: string };

/** 一处模板出现：whole 表示整个字符串恰好是这一个模板；path 是它在值中的位置。 */
export interface TemplateOccurrence {
  raw: string;
  reference: TemplateReference | undefined;
  whole: boolean;
  path: ReadonlyArray<string | number>;
}

const TEMPLATE = /\$\{([^}]*)\}/g;
const WHOLE_TEMPLATE = /^\$\{([^}]*)\}$/;
const PARAM_EXPRESSION = /^params((?:\.[^.\s?]+)+)$/;
const OUTPUT_EXPRESSION = new RegExp(
  `^nodes\\.(${IDENTIFIER_SOURCE})\\.outputs\\.(${IDENTIFIER_SOURCE})$`,
);

/** 解析 `${` 与 `}` 之间的表达式；不认识的写法返回 undefined。 */
export function parseReference(raw: string): TemplateReference | undefined {
  const expression = raw.trim();
  const optional = expression.endsWith("?");
  const body = optional ? expression.slice(0, -1).trimEnd() : expression;

  const output = OUTPUT_EXPRESSION.exec(body);
  if (output?.[1] && output[2]) {
    return { kind: "output", expression, optional, node: output[1], output: output[2] };
  }

  const param = PARAM_EXPRESSION.exec(body);
  if (param?.[1]) {
    const [name, ...rest] = param[1].slice(1).split(".");
    if (name) return { kind: "param", expression, optional, name, path: rest };
  }

  return undefined;
}

/** 收集值（含嵌套数组 / 对象）中出现的全部模板，path 记录它在值中的位置。 */
export function templateOccurrences(value: JsonValue): TemplateOccurrence[] {
  const occurrences: TemplateOccurrence[] = [];
  visitStrings(value, (text, path) => {
    const whole = WHOLE_TEMPLATE.exec(text);
    if (whole) {
      const raw = whole[1] ?? "";
      occurrences.push({ raw, reference: parseReference(raw), whole: true, path });
      return;
    }
    for (const match of text.matchAll(TEMPLATE)) {
      const raw = match[1] ?? "";
      occurrences.push({ raw, reference: parseReference(raw), whole: false, path });
    }
  });
  return occurrences;
}

/**
 * 替换值中的全部模板。整串模板替换为解析出的原值（可为对象、数字、null），
 * 嵌在字符串中的模板替换为其字符串形式。调用方保证工作流已通过校验，表达式都可识别。
 */
export function substituteTemplates(
  value: JsonValue,
  resolve: (reference: TemplateReference) => JsonValue,
): JsonValue {
  if (Array.isArray(value)) return value.map((item) => substituteTemplates(item, resolve));
  if (isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, substituteTemplates(item, resolve)]),
    );
  }
  if (typeof value !== "string") return value;

  const whole = WHOLE_TEMPLATE.exec(value);
  if (whole) return resolve(requireReference(whole[1] ?? ""));

  return value.replace(TEMPLATE, (_match, raw: string) =>
    formatEmbedded(resolve(requireReference(raw))),
  );
}

function requireReference(raw: string): TemplateReference {
  const reference = parseReference(raw);
  if (!reference) throw new Error(`Unknown workflow input expression: ${raw}`);
  return reference;
}

function visitStrings(
  value: JsonValue,
  visit: (text: string, path: ReadonlyArray<string | number>) => void,
  path: ReadonlyArray<string | number> = [],
): void {
  if (typeof value === "string") {
    visit(value, path);
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => visitStrings(item, visit, [...path, index]));
  } else if (isJsonObject(value)) {
    for (const [key, item] of Object.entries(value)) visitStrings(item, visit, [...path, key]);
  }
}

function formatEmbedded(value: JsonValue): string {
  if (typeof value === "string") return value;
  if (value === null || typeof value !== "object") return String(value);
  return JSON.stringify(value);
}
