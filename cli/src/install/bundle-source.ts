import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { extractZip } from "../shared/zip.ts";

const REMOTE_SOURCE_PATTERN = /^https?:\/\//i;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;

export interface BundleSource {
  root: string;
  /** 展示给用户的来源：URL 保持原样，目录与本地 zip 为绝对路径。 */
  label: string;
  cleanup(): Promise<void>;
}

/** 解析 `install --from` 的来源：本地 .zip 或 http(s) zip 链接。 */
export async function prepareBundleSource(from: string): Promise<BundleSource> {
  if (REMOTE_SOURCE_PATTERN.test(from)) {
    const archive = await downloadZip(from);
    return prepareArchive(archive, from);
  }

  const resolved = path.resolve(from);
  const stats = await statOrUndefined(resolved);
  if (!stats) {
    // 不存在时交给 loadBundle 报告统一的“bundle 不存在”。
    return { root: resolved, label: resolved, cleanup: noop };
  }
  if (stats.isDirectory()) {
    throw new Error(`不支持的 bundle 来源：${resolved}；先执行 kora-wf pack 打包成 zip`);
  }
  if (!stats.isFile()) {
    throw new Error(`bundle 来源不是普通文件：${resolved}`);
  }
  if (path.extname(resolved).toLowerCase() !== ".zip") {
    throw new Error(`bundle 来源必须是 .zip 文件或 http(s) zip 链接：${resolved}`);
  }
  return prepareArchive(await readFile(resolved), resolved);
}

async function prepareArchive(archive: Buffer, label: string): Promise<BundleSource> {
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "kora-wf-bundle-"));
  try {
    await extractZip(archive, temporaryRoot);
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true });
    throw new Error(`解压 bundle 失败：${label}（${errorMessage(error)}）`);
  }

  try {
    const root = await resolveBundleRoot(temporaryRoot, label);
    return {
      root,
      label,
      cleanup: () => rm(temporaryRoot, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(temporaryRoot, { recursive: true, force: true });
    throw error;
  }
}

async function resolveBundleRoot(temporaryRoot: string, label: string): Promise<string> {
  if (await isFile(path.join(temporaryRoot, "workflow.yaml"))) return temporaryRoot;

  const entries = await readdir(temporaryRoot, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory() && entry.name !== "__MACOSX")
    .map((entry) => entry.name);
  if (directories.length === 1) {
    const only = directories[0];
    if (only !== undefined) {
      const candidate = path.join(temporaryRoot, only);
      if (await isFile(path.join(candidate, "workflow.yaml"))) return candidate;
    }
  }
  throw new Error(`zip 中未找到 workflow.yaml：${label}`);
}

async function downloadZip(url: string): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
  } catch (error) {
    throw new Error(`下载 zip 失败：${url}（${errorMessage(error)}）`);
  }
  if (!response.ok) {
    await cancelBody(response);
    throw new Error(`下载 zip 失败：${url}（HTTP ${response.status}）`);
  }

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_ARCHIVE_BYTES) {
    await cancelBody(response);
    throw new Error(tooLargeMessage(url));
  }

  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ARCHIVE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(tooLargeMessage(url));
      }
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("zip 文件过大")) throw error;
    throw new Error(`下载 zip 失败：${url}（${errorMessage(error)}）`);
  }
  return Buffer.concat(chunks);
}

function tooLargeMessage(url: string): string {
  return `zip 文件过大：${url}（上限 ${MAX_ARCHIVE_BYTES / 1024 / 1024} MB）`;
}

async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

async function isFile(filePath: string): Promise<boolean> {
  const stats = await statOrUndefined(filePath);
  return stats?.isFile() === true;
}

/** 用户给出的路径跟随符号链接，与校验 bundle 内部时的 `lstat` 不同。 */
async function statOrUndefined(filePath: string): Promise<
  Awaited<ReturnType<typeof stat>> | undefined
> {
  try {
    return await stat(filePath);
  } catch {
    return undefined;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function noop(): Promise<void> {}
