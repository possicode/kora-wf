/**
 * 业务响应码（参考 task-flow-server 的 MM/SS/XX 格式）
 *
 * 编码结构：
 * - 通用响应码：从 0 递增，用于系统级通用错误，编号与 task-flow-server 一致
 * - MM/SS/XX 格式：用于模块级业务错误
 *   - MM：模块标识（11-99）
 *     - 11：run 模块
 *     - 12：工作流模块
 *   - SS：服务标识（01-99），对应一个接口或操作
 *   - XX：服务内具体错误（01-99）
 *
 * 业务代码抛 `new BoardError(<响应码>, 细节?)`，服务端原样写入响应体，HTTP 状态恒为 200。
 */

export interface ResCodeItem {
  code: number;
  msg: string;
}

export const GENERAL_RES_CODE = {
  SUCCESS: { code: 0, msg: "success" },
  SERVER_ERROR: { code: 1, msg: "服务内部错误" },
  PARAM_ERROR: { code: 3, msg: "参数错误" },
  NOT_FOUND: { code: 4, msg: "接口不存在" },
} as const satisfies Record<string, ResCodeItem>;

export const RUN_RES_CODE = {
  FIND_RUN_DETAIL: {
    RUN_NOT_FOUND: { code: 110101, msg: "run 不存在" },
    SCHEMA_UNSUPPORTED: { code: 110102, msg: "run 数据版本不受支持，请升级 kora-wf" },
    STATE_INVALID: { code: 110103, msg: "run.json 已损坏" },
    SNAPSHOT_INVALID: { code: 110104, msg: "工作流快照 workflow.json 已损坏" },
  },
} as const satisfies Record<string, Record<string, ResCodeItem>>;

export const WORKFLOW_RES_CODE = {
  FIND_WORKFLOW_DETAIL: {
    WORKFLOW_DIR_MISSING: { code: 120101, msg: "未安装 kora-wf 技能，没有可用的工作流目录" },
    WORKFLOW_NOT_FOUND: { code: 120102, msg: "工作流不存在" },
    WORKFLOW_INVALID: { code: 120103, msg: "工作流定义无法解析" },
  },
} as const satisfies Record<string, Record<string, ResCodeItem>>;
