import path from "node:path";

/** 技能名来自不可信的 YAML：只接受单段目录名，避免读到技能目录之外。 */
export function isPlainName(name: string): boolean {
  return name === path.basename(name) && name !== "." && name !== "..";
}
