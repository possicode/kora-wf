import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseInstallScope, resolveTargetRoot } from "../src/install/scope.ts";

describe("install scope", () => {
  it("接受 project 和 user 安装级别", () => {
    expect(parseInstallScope("project")).toBe("project");
    expect(parseInstallScope(" USER ")).toBe("user");
  });

  it("拒绝未知安装级别", () => {
    expect(() => parseInstallScope("global")).toThrow(
      /不支持的安装级别：global/,
    );
  });

  it("project 级别安装到当前命令目录", () => {
    const cwd = path.join(path.sep, "workspace", "example-project");

    expect(
      resolveTargetRoot({
        scope: "project",
        cwd,
        home: path.join(path.sep, "home", "example"),
      }),
    ).toBe(cwd);
  });

  it("user 级别安装到用户根目录", () => {
    const home = path.join(path.sep, "home", "example");

    expect(
      resolveTargetRoot({
        scope: "user",
        cwd: path.join(path.sep, "workspace", "example-project"),
        home,
      }),
    ).toBe(home);
  });
});
