import { describe, expect, it } from "vitest";
import { EngineAction, nodeReportStatuses } from "../src/protocol.js";
import { artifactStateSchema } from "../src/state/schema.js";

describe("engine protocol", () => {
  it("keeps node statuses to one word and engine actions to two words", () => {
    expect(nodeReportStatuses.every((status) => /^[a-z]+$/.test(status))).toBe(true);
    expect(Object.values(EngineAction).every((action) => /^[a-z]+_[a-z]+$/.test(action))).toBe(true);
  });

  it("requires stored artifact paths to be absolute", () => {
    expect(() =>
      artifactStateSchema.parse({
        path: "output/requirements.md",
        type: "file",
      }),
    ).toThrow("Artifact path must be absolute");
  });
});
