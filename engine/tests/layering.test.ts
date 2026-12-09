import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** 模块依赖方向：每一层只能依赖右侧列出的层。 */
const ALLOWED: Record<string, readonly string[]> = {
  protocol: [],
  definition: ["protocol"],
  run: ["protocol"],
  artifacts: ["protocol"],
  conventions: ["protocol", "definition"],
  validation: ["protocol", "definition", "conventions"],
  orchestration: ["protocol", "definition", "conventions", "validation", "run", "artifacts"],
  cli: ["protocol", "orchestration"],
};

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

describe("module layering", () => {
  it("keeps dependencies pointing inwards", async () => {
    const violations: string[] = [];
    for (const [layer, allowed] of Object.entries(ALLOWED)) {
      for (const file of await sourceFiles(path.join(SRC, layer))) {
        for (const target of await importedLayers(file)) {
          if (target !== layer && !allowed.includes(target)) {
            violations.push(`${path.relative(SRC, file)} → ${target}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? sourceFiles(full) : Promise.resolve([full]);
    }),
  );
  return nested.flat().filter((file) => file.endsWith(".ts"));
}

async function importedLayers(file: string): Promise<string[]> {
  const source = await readFile(file, "utf8");
  const layers: string[] = [];
  for (const match of source.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const resolved = path.relative(SRC, path.resolve(path.dirname(file), match[1] ?? ""));
    const layer = resolved.split(path.sep)[0];
    if (layer && !layer.startsWith("..")) layers.push(layer.replace(/\.js$/, ""));
  }
  return layers;
}
