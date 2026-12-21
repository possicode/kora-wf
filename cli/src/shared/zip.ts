import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const ZIP64_MARKER_16 = 0xffff;
const ZIP64_MARKER_32 = 0xffffffff;
const MAX_ENTRY_COUNT = 10_000;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const SYMLINK_MODE = 0o120000;
const DEFLATE_METHOD = 8;
const ZIP_VERSION = 20;
/** 名称按 UTF-8 编码，与解压侧的 `utf8` 解码对应。 */
const UTF8_FLAG = 0x0800;
/** 固定为 1980-01-01：同样的输入产出同样的字节，便于比对。 */
const DOS_DATE = 0x0021;
const DOS_TIME = 0;

interface ZipEntry {
  rawName: string;
  method: number;
  flags: number;
  crc: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  externalAttributes: number;
}

/**
 * 把 zip 内容解压到空目录。只支持未加密、非分卷、非 ZIP64 的 stored/deflate 条目，
 * 并拒绝越界路径、符号链接和打包工具生成的元数据。
 */
export async function extractZip(archive: Buffer, destination: string): Promise<void> {
  const root = path.resolve(destination);
  const entries = readCentralDirectory(archive);
  await mkdir(root, { recursive: true });

  for (const entry of entries) {
    const normalized = normalizeEntryPath(entry.rawName);
    const isDirectory = /[\\/]$/.test(entry.rawName);
    if (normalized === undefined) continue;
    if (isIgnoredMetadata(normalized)) continue;

    const target = path.resolve(root, ...normalized.split("/"));
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error(`zip 条目路径越界：${entry.rawName}`);
    }
    if (isDirectory) {
      await mkdir(target, { recursive: true });
      continue;
    }

    if ((entry.flags & 0x1) !== 0) {
      throw new Error(`不支持加密的 zip 条目：${entry.rawName}`);
    }
    if (isSymlink(entry.externalAttributes)) {
      throw new Error(`zip 包含不支持的符号链接：${entry.rawName}`);
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, readEntryData(archive, entry));
  }
}

export interface ZipFile {
  /** 归档内路径，用 `/` 分隔，不能以 `/` 开头。 */
  name: string;
  data: Buffer;
}

/**
 * 把文件列表打成 zip。只写所给的文件，不写目录条目（解压侧按需建目录）；
 * 统一 deflate、UTF-8 名称与固定时间戳，相同输入得到相同字节。
 */
export function createZip(files: readonly ZipFile[]): Buffer {
  if (files.length > MAX_ENTRY_COUNT) {
    throw new Error(`zip 条目过多（上限 ${MAX_ENTRY_COUNT}）`);
  }

  const chunks: Buffer[] = [];
  const centralRecords: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(archivePath(file.name), "utf8");
    if (name.length > 0xffff) throw new Error(`zip 条目名称过长：${file.name}`);
    assertFits32(file.data.length, "zip 条目大小");

    const compressed = deflateRawSync(file.data);
    const checksum = crc32(file.data) >>> 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_FILE_HEADER_SIGNATURE, 0);
    local.writeUInt16LE(ZIP_VERSION, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(DEFLATE_METHOD, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(CENTRAL_DIRECTORY_SIGNATURE, 0);
    record.writeUInt16LE(ZIP_VERSION, 4);
    record.writeUInt16LE(ZIP_VERSION, 6);
    record.writeUInt16LE(UTF8_FLAG, 8);
    record.writeUInt16LE(DEFLATE_METHOD, 10);
    record.writeUInt16LE(DOS_TIME, 12);
    record.writeUInt16LE(DOS_DATE, 14);
    record.writeUInt32LE(checksum, 16);
    record.writeUInt32LE(compressed.length, 20);
    record.writeUInt32LE(file.data.length, 24);
    record.writeUInt16LE(name.length, 28);
    record.writeUInt32LE(offset, 42);

    chunks.push(local, name, compressed);
    centralRecords.push(record, name);
    offset += local.length + name.length + compressed.length;
    assertFits32(offset, "zip 体积");
  }

  const centralDirectory = Buffer.concat(centralRecords);
  assertFits32(centralDirectory.length, "zip 中央目录大小");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(EOCD_SIGNATURE, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...chunks, centralDirectory, end]);
}

function archivePath(name: string): string {
  const invalid =
    name === "" ||
    name.startsWith("/") ||
    name.includes("\\") ||
    name.split("/").some((segment) => segment === "" || segment === "." || segment === "..");
  if (invalid) throw new Error(`zip 条目名称非法：${name}`);
  return name;
}

function assertFits32(value: number, label: string): void {
  if (value > ZIP64_MARKER_32) throw new Error(`${label}超过 zip 上限（4 GB）`);
}

function readCentralDirectory(archive: Buffer): ZipEntry[] {
  if (archive.length < 22) throw new Error("不是有效的 zip 文件");
  const eocdOffset = findEndOfCentralDirectory(archive);
  const diskNumber = archive.readUInt16LE(eocdOffset + 4);
  const centralDirectoryDisk = archive.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = archive.readUInt16LE(eocdOffset + 8);
  const totalEntries = archive.readUInt16LE(eocdOffset + 10);
  const centralDirectorySize = archive.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = archive.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || centralDirectoryDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error("不支持分卷 zip 文件");
  }
  if (
    entriesOnDisk === ZIP64_MARKER_16 ||
    totalEntries === ZIP64_MARKER_16 ||
    centralDirectorySize === ZIP64_MARKER_32 ||
    centralDirectoryOffset === ZIP64_MARKER_32
  ) {
    throw new Error("不支持 ZIP64 格式的 zip 文件");
  }
  if (totalEntries > MAX_ENTRY_COUNT) {
    throw new Error(`zip 条目过多（上限 ${MAX_ENTRY_COUNT}）`);
  }
  const centralDirectoryEnd = centralDirectoryOffset + centralDirectorySize;
  if (centralDirectoryEnd > eocdOffset) {
    throw new Error("zip 文件已损坏：中央目录越界");
  }

  const entries: ZipEntry[] = [];
  let totalUncompressedBytes = 0;
  let cursor = centralDirectoryOffset;
  for (let index = 0; index < totalEntries; index++) {
    if (
      cursor + 46 > centralDirectoryEnd ||
      archive.readUInt32LE(cursor) !== CENTRAL_DIRECTORY_SIGNATURE
    ) {
      throw new Error("zip 文件已损坏：中央目录记录无效");
    }
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const entryCrc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const externalAttributes = archive.readUInt32LE(cursor + 38);
    const localHeaderOffset = archive.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const next = nameStart + nameLength + extraLength + commentLength;
    if (next > centralDirectoryEnd) {
      throw new Error("zip 文件已损坏：中央目录记录越界");
    }
    if (
      compressedSize === ZIP64_MARKER_32 ||
      uncompressedSize === ZIP64_MARKER_32 ||
      localHeaderOffset === ZIP64_MARKER_32
    ) {
      throw new Error("不支持 ZIP64 格式的 zip 文件");
    }

    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error("zip 解压后体积过大");
    }
    entries.push({
      rawName: archive.subarray(nameStart, nameStart + nameLength).toString("utf8"),
      method,
      flags,
      crc: entryCrc,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      externalAttributes,
    });
    cursor = next;
  }
  return entries;
}

function findEndOfCentralDirectory(archive: Buffer): number {
  const earliest = Math.max(0, archive.length - 22 - 0xffff);
  for (let offset = archive.length - 22; offset >= earliest; offset--) {
    if (archive.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    const commentLength = archive.readUInt16LE(offset + 20);
    if (offset + 22 + commentLength === archive.length) return offset;
  }
  throw new Error("不是有效的 zip 文件");
}

function normalizeEntryPath(rawName: string): string | undefined {
  if (rawName.includes("\0")) throw new Error(`zip 条目名称非法：${rawName}`);
  const slashed = rawName.replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[A-Za-z]:/.test(slashed)) {
    throw new Error(`zip 条目路径越界：${rawName}`);
  }
  const segments = slashed
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");
  if (segments.some((segment) => segment === "..")) {
    throw new Error(`zip 条目路径越界：${rawName}`);
  }
  return segments.length === 0 ? undefined : segments.join("/");
}

function isIgnoredMetadata(relativePath: string): boolean {
  const segments = relativePath.split("/");
  if (segments[0] === "__MACOSX") return true;
  const base = segments[segments.length - 1] ?? "";
  return base === ".DS_Store" || base.startsWith("._") || base === "Thumbs.db";
}

function isSymlink(externalAttributes: number): boolean {
  const unixMode = (externalAttributes >>> 16) & 0xffff;
  return (unixMode & 0o170000) === SYMLINK_MODE;
}

function readEntryData(archive: Buffer, entry: ZipEntry): Buffer {
  const offset = entry.localHeaderOffset;
  if (
    offset + 30 > archive.length ||
    archive.readUInt32LE(offset) !== LOCAL_FILE_HEADER_SIGNATURE
  ) {
    throw new Error(`zip 文件已损坏：条目缺少本地文件头：${entry.rawName}`);
  }
  const nameLength = archive.readUInt16LE(offset + 26);
  const extraLength = archive.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > archive.length) {
    throw new Error(`zip 文件已损坏：条目数据越界：${entry.rawName}`);
  }
  const compressed = archive.subarray(dataStart, dataEnd);

  let data: Buffer;
  if (entry.method === 0) {
    data = Buffer.from(compressed);
  } else if (entry.method === 8) {
    try {
      data = inflateRawSync(compressed, {
        maxOutputLength: Math.max(entry.uncompressedSize, 1),
      });
    } catch {
      throw new Error(`zip 条目解压失败：${entry.rawName}`);
    }
  } else {
    throw new Error(`不支持的 zip 压缩方式（${entry.method}）：${entry.rawName}`);
  }

  if (data.length !== entry.uncompressedSize) {
    throw new Error(`zip 条目大小不一致：${entry.rawName}`);
  }
  if ((crc32(data) >>> 0) !== entry.crc) {
    throw new Error(`zip 条目校验失败：${entry.rawName}`);
  }
  return data;
}
