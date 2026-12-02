/**
 * 前端唯一的跨包引用：contract.ts 只含类型，所以这里也只能导出类型。
 */
export type * from "../../cli/src/board/contract.ts";
