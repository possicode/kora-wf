import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";

/**
 * 把 board/web 的构建产物复制到 cli/web。
 *
 * 只有发布物（cli）可以写自己的发布目录：web 只管构建到 board/web/dist，
 * cli 在 prepack 时整目录替换，避免旧 hash 文件残留。
 */
const cliRoot = path.resolve(import.meta.dirname, "..");
const source = path.resolve(cliRoot, "../board/web/dist");
const target = path.join(cliRoot, "web");

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });

process.stdout.write(`Assembled board web assets at ${target}\n`);
