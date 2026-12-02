import os from "node:os";
import path from "node:path";

export const INSTALL_SCOPES = ["project", "user"] as const;

export type InstallScope = (typeof INSTALL_SCOPES)[number];

export function parseInstallScope(value: string): InstallScope {
  const normalized = value.trim().toLowerCase();
  if (INSTALL_SCOPES.includes(normalized as InstallScope)) {
    return normalized as InstallScope;
  }

  throw new Error(
    `不支持的安装级别：${value}（可选：${INSTALL_SCOPES.join("、")}）`,
  );
}

interface ResolveTargetRootOptions {
  scope: InstallScope;
  cwd?: string;
  home?: string;
}

export function resolveTargetRoot({
  scope,
  cwd = process.cwd(),
  home = os.homedir(),
}: ResolveTargetRootOptions): string {
  return path.resolve(scope === "user" ? home : cwd);
}
