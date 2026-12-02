import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { parseInstallScope, resolveTargetRoot } from "../src/scope.js";

describe("install scope", () => {
  it("接受 project 和 user 安装级别", () => {
    assert.equal(parseInstallScope("project"), "project");
    assert.equal(parseInstallScope(" USER "), "user");
  });

  it("拒绝未知安装级别", () => {
    assert.throws(
      () => parseInstallScope("global"),
      /不支持的安装级别：global/,
    );
  });

  it("project 级别安装到当前命令目录", () => {
    const cwd = path.join(path.sep, "workspace", "example-project");

    assert.equal(
      resolveTargetRoot({
        scope: "project",
        cwd,
        home: path.join(path.sep, "home", "example"),
      }),
      cwd,
    );
  });

  it("user 级别安装到用户根目录", () => {
    const home = path.join(path.sep, "home", "example");

    assert.equal(
      resolveTargetRoot({
        scope: "user",
        cwd: path.join(path.sep, "workspace", "example-project"),
        home,
      }),
      home,
    );
  });
});
