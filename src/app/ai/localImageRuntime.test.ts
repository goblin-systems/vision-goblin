import { describe, expect, it, vi } from "vitest";
import { getLocalImageRuntimeStatus, installLocalImageRuntime } from "./localImageRuntime";

describe("local image runtime manager", () => {
  it("requests status for the configured backend", async () => {
    const invoke = vi.fn(async () => ({
      installed: false,
      backend: "vulkan",
      version: "master-782-b290693",
      downloadSizeBytes: 37_747_777,
      runnerPath: null,
    }));

    const result = await getLocalImageRuntimeStatus("auto", invoke);

    expect(invoke).toHaveBeenCalledWith("local_image_runtime_status", { backend: "auto" });
    expect(result.backend).toBe("vulkan");
    expect(result.installed).toBe(false);
  });

  it("installs the configured backend through the native manager", async () => {
    const invoke = vi.fn(async () => ({
      installed: true,
      backend: "vulkan",
      version: "master-782-b290693",
      downloadSizeBytes: 37_747_777,
      runnerPath: "C:/app/local-image-runners/vulkan/sd-cli.exe",
    }));

    const result = await installLocalImageRuntime("vulkan", invoke);

    expect(invoke).toHaveBeenCalledWith("local_image_runtime_install", { backend: "vulkan" });
    expect(result.installed).toBe(true);
  });
});
