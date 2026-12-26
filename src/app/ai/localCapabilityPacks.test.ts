import { describe, expect, it, vi } from "vitest";
import {
  buildCapabilityPackInstallPlan,
  capabilityPackDownloadSize,
  getLocalAiCapabilities,
  installLocalCapabilityPackWithDependencies,
  listLocalCapabilityPackCatalog,
  type LocalAiCapabilityStatus,
  type LocalCapabilityPackManifest,
} from "./localCapabilityPacks";

function manifest(overrides: Partial<LocalCapabilityPackManifest> & Pick<LocalCapabilityPackManifest, "id">): LocalCapabilityPackManifest {
  const { id, ...rest } = overrides;
  return {
    schemaVersion: 2,
    id,
    version: "v1",
    families: ["captioning"],
    model: overrides.id,
    dependencies: [],
    provenance: "Pinned upstream release.",
    artifacts: [{
      kind: "model",
      installMethod: "raw",
      fileName: `${overrides.id}.bin`,
      url: `https://example.test/${overrides.id}.bin`,
      sha256: "a".repeat(64),
      sizeBytes: 100,
      licenseId: "apache",
    }],
    licenses: [{
      id: "apache",
      name: "Apache License 2.0",
      spdxId: "Apache-2.0",
      url: "https://www.apache.org/licenses/LICENSE-2.0",
      requiresAcceptance: false,
    }],
    ...rest,
  };
}

describe("local capability packs", () => {
  it("loads the backend-specific catalog and capability status with exact command arguments", async () => {
    const qwen = manifest({ id: "qwen" });
    const statuses: LocalAiCapabilityStatus[] = [{
      family: "captioning",
      ready: false,
      installedPackId: null,
      model: null,
      installablePackIds: ["qwen"],
    }];
    const invoke = vi.fn(async (command: string) => command === "local_ai_capability_pack_catalog" ? [qwen] : statuses);

    await expect(listLocalCapabilityPackCatalog("vulkan", invoke)).resolves.toEqual([qwen]);
    await expect(getLocalAiCapabilities(invoke)).resolves.toEqual(statuses);
    expect(invoke).toHaveBeenNthCalledWith(1, "local_ai_capability_pack_catalog", { backend: "vulkan" });
    expect(invoke).toHaveBeenNthCalledWith(2, "local_ai_capabilities");
  });

  it("aggregates all artifact download sizes", () => {
    const pack = manifest({
      id: "qwen",
      artifacts: [
        { kind: "model", installMethod: "raw", fileName: "model", url: "https://example.test/model", sha256: "a".repeat(64), sizeBytes: 1_500, licenseId: "apache" },
        { kind: "runtime", installMethod: "zip", fileName: "runtime", url: "https://example.test/runtime", sha256: "b".repeat(64), sizeBytes: 2_500, licenseId: "apache" },
      ],
    });

    expect(capabilityPackDownloadSize(pack)).toBe(4_000);
  });

  it("orders dependencies before the requested pack and skips installed packs", () => {
    const qwen = manifest({ id: "qwen" });
    const sam = manifest({ id: "sam", families: ["segmentation"], dependencies: ["qwen"] });

    expect(buildCapabilityPackInstallPlan("sam", [qwen, sam], [])).toEqual([qwen, sam]);
    expect(buildCapabilityPackInstallPlan("sam", [qwen, sam], [{
      family: "captioning",
      ready: true,
      installedPackId: "qwen",
      model: "qwen",
      installablePackIds: ["qwen"],
    }])).toEqual([sam]);
  });

  it("installs dependencies sequentially in catalog order before the target", async () => {
    const qwen = manifest({ id: "qwen" });
    const sam = manifest({ id: "sam", families: ["segmentation"], dependencies: ["qwen"] });
    const qwenReady: LocalAiCapabilityStatus[] = [{ family: "captioning", ready: true, installedPackId: "qwen", model: "qwen", installablePackIds: ["qwen"] }];
    const allReady: LocalAiCapabilityStatus[] = [
      ...qwenReady,
      { family: "segmentation", ready: true, installedPackId: "sam", model: "sam", installablePackIds: ["sam"] },
    ];
    const invoke = vi.fn(async (_command: string, args?: Record<string, unknown>) => args?.packId === "qwen" ? qwenReady : allReady);
    const progress: string[] = [];

    const result = await installLocalCapabilityPackWithDependencies({
      packId: "sam",
      backend: "vulkan",
      licenseAccepted: true,
      catalog: [qwen, sam],
      capabilities: [],
      onInstalling: (pack) => progress.push(pack.id),
    }, invoke);

    expect(progress).toEqual(["qwen", "sam"]);
    expect(invoke.mock.calls).toEqual([
      ["local_ai_capability_pack_install", { packId: "qwen", backend: "vulkan", licenseAccepted: true }],
      ["local_ai_capability_pack_install", { packId: "sam", backend: "vulkan", licenseAccepted: true }],
    ]);
    expect(result).toEqual(allReady);
  });

  it("fails clearly when a dependency is absent from the catalog", () => {
    const sam = manifest({ id: "sam", dependencies: ["qwen"] });

    expect(() => buildCapabilityPackInstallPlan("sam", [sam], [])).toThrow("dependency 'qwen'");
  });
});
