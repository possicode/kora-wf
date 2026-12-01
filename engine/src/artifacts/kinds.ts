import type { Stats } from "node:fs";
import { ArtifactType } from "../protocol/context.js";
import { directoryKind } from "./directory.js";
import { fileKind } from "./file.js";

/**
 * 产物类型注册表。新增类型：在 ArtifactType 加枚举值，写一个实现 ArtifactKind 的文件，
 * 注册到这里；漏注册时编译器报错。
 */
export interface ArtifactKind {
  /** 检查一个已存在的路径是否符合该类型；返回问题描述，合格返回 undefined。 */
  inspect(absolutePath: string, stats: Stats): Promise<string | undefined>;
}

export const artifactKinds: Record<ArtifactType, ArtifactKind> = {
  [ArtifactType.FILE]: fileKind,
  [ArtifactType.DIRECTORY]: directoryKind,
};
