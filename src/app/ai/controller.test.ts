import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDefaultSettings, type VisionSettings } from "../../settings";
import type { AiTaskFamily } from "./types";
import type { DiscoveredModel, ModelDiscoveryResult, ModelDiscoveryService } from "./modelDiscovery";

const secureStoreMocks = vi.hoisted(() => ({
  clearAiProviderSecret: vi.fn(async () => {}),
  getAiProviderSecret: vi.fn(async () => null),
  hasAiProviderSecret: vi.fn(async () => false),
  storeAiProviderSecret: vi.fn(async () => {}),
}));

const modelDiscoveryMocks = vi.hoisted(() => {
  const modelsForFamily = new Map<string, DiscoveredModel[]>();
  const cachedResults = new Map<string, ModelDiscoveryResult>();
  const service: ModelDiscoveryService = {
    discoverModels: vi.fn(async (providerId) => {
      const cached = cachedResults.get(providerId);
      if (cached) return cached;
      return { ok: true, providerId, models: [], fetchedAt: new Date().toISOString() };
    }),
    getCachedModels: vi.fn((providerId) => cachedResults.get(providerId) ?? null),
    getModelsForFamily: vi.fn((providerId, family) => {
      const key = `${providerId}:${family}`;
      return modelsForFamily.get(key) ?? [];
    }),
    clearCache: vi.fn(),
  };
  return {
    createModelDiscoveryService: vi.fn(() => service),
    service,
    modelsForFamily,
    cachedResults,
  };
});

vi.mock("@goblin-systems/goblin-design-system", async () => {
  const actual = await vi.importActual<typeof import("@goblin-systems/goblin-design-system")>("@goblin-systems/goblin-design-system");
  return {
    ...actual,
    applyIcons: vi.fn(),
  };
});

const inspectionModalMocks = vi.hoisted(() => ({
  openAiJobInspectionModal: vi.fn(),
}));

const eventMocks = vi.hoisted(() => {
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  return {
    listeners,
    listen: vi.fn(async (event: string, handler: (event: { payload: unknown }) => void) => {
      listeners.set(event, handler);
      return () => listeners.delete(event);
    }),
  };
});

const capabilityPackMocks = vi.hoisted(() => ({
  listLocalCapabilityPackCatalog: vi.fn<() => Promise<unknown[]>>(async () => []),
  getLocalAiCapabilities: vi.fn<() => Promise<unknown[]>>(async () => []),
  installLocalCapabilityPackWithDependencies: vi.fn<() => Promise<unknown[]>>(async () => []),
}));

vi.mock("./inspectionModal", () => inspectionModalMocks);

vi.mock("@tauri-apps/api/event", () => ({ listen: eventMocks.listen }));

vi.mock("./secureStore", () => secureStoreMocks);

vi.mock("./modelDiscovery", () => ({
  createModelDiscoveryService: modelDiscoveryMocks.createModelDiscoveryService,
}));

vi.mock("./localCapabilityPacks", async () => {
  const actual = await vi.importActual<typeof import("./localCapabilityPacks")>("./localCapabilityPacks");
  return { ...actual, ...capabilityPackMocks };
});

describe("AI controller", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="ai-routing-grid"></div>
      <div id="ai-provider-openai-compatible-secret-status"></div>
      <div id="ai-provider-openai-compatible-status"></div>
      <div id="ai-provider-gemini-secret-status"></div>
      <div id="ai-provider-gemini-status"></div>
      <input id="ai-show-estimated-costs-checkbox" type="checkbox" />
      <input id="ai-provider-openai-compatible-enabled" type="checkbox" />
      <input id="ai-provider-openai-compatible-endpoint" type="text" />
      <input id="ai-provider-gemini-enabled" type="checkbox" />
      <input id="ai-provider-gemini-endpoint" type="text" />
      <div id="ai-jobs-summary"></div>
      <button id="ai-jobs-status-btn" type="button"><span></span></button>
      <div id="ai-jobs-list"></div>
      <input id="ai-provider-openai-compatible-secret" type="password" />
      <button id="ai-provider-openai-compatible-save-secret-btn" type="button"></button>
      <button id="ai-provider-openai-compatible-clear-secret-btn" type="button"></button>
      <button id="ai-provider-openai-compatible-validate-btn" type="button"></button>
      <input id="ai-provider-gemini-secret" type="password" />
      <button id="ai-provider-gemini-save-secret-btn" type="button"></button>
      <button id="ai-provider-gemini-clear-secret-btn" type="button"></button>
      <button id="ai-provider-gemini-validate-btn" type="button"></button>
      <button id="focus-ai-jobs-btn" type="button"></button>
      <button id="focus-ai-settings-btn" type="button"></button>
      <div id="ai-settings-modal" class="modal-backdrop" hidden></div>
      <section id="ai-jobs-panel"></section>
    `;
    vi.clearAllMocks();
    modelDiscoveryMocks.modelsForFamily.clear();
    modelDiscoveryMocks.cachedResults.clear();
    eventMocks.listeners.clear();
  });

  it("renders exactly 'AI idle' without helper text when no jobs need attention", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.render();

    const summary = document.getElementById("ai-jobs-summary");
    const statusBtn = document.getElementById("ai-jobs-status-btn") as HTMLButtonElement;
    const label = statusBtn.querySelector<HTMLElement>("[data-ai-jobs-status-label]");
    const spinner = statusBtn.querySelector<HTMLElement>("[data-ai-jobs-status-spinner]");

    expect(summary?.textContent).toBe("AI idle");
    expect(statusBtn.textContent?.replace(/\s+/g, " ").trim()).toBe("AI idle");
    expect(statusBtn.textContent).not.toContain("Validation and future tool jobs appear here.");
    expect(label?.textContent).toBe("AI idle");
    expect(statusBtn.classList.contains("is-loading")).toBe(false);
    expect(statusBtn.getAttribute("aria-busy")).toBe("false");
    expect(spinner).not.toBeNull();
    expect(spinner?.hidden).toBe(true);
  });

  it("shows a right-aligned spinner on the jobs status button when AI is not idle", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.render();
    controller.queueValidation("openai-compatible");

    const statusBtn = document.getElementById("ai-jobs-status-btn") as HTMLButtonElement;
    const label = statusBtn.querySelector<HTMLElement>("[data-ai-jobs-status-label]");
    const spinner = statusBtn.querySelector<HTMLElement>("[data-ai-jobs-status-spinner]");

    expect(label?.textContent).toBe("AI 1 running.");
    expect(statusBtn.classList.contains("is-loading")).toBe(true);
    expect(statusBtn.getAttribute("aria-busy")).toBe("true");
    expect(spinner).not.toBeNull();
    expect(spinner?.hidden).toBe(false);
    expect(label?.nextElementSibling).toBe(spinner);
  });

  it("opens provider configuration and task routing as separate settings destinations", async () => {
    document.getElementById("ai-settings-modal")!.innerHTML = `
      <h3 id="ai-settings-title"></h3>
      <p id="ai-settings-description"></p>
      <section data-ai-settings-section="openai"></section>
      <section data-ai-settings-section="gemini"></section>
      <section data-ai-settings-section="local-ai"></section>
      <section data-ai-settings-section="routing"></section>
    `;
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    await controller.focusSettings("gemini");
    expect(document.getElementById("ai-settings-title")?.textContent).toBe("AI Provider: Google Gemini");
    expect(document.querySelector<HTMLElement>('[data-ai-settings-section="gemini"]')?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('[data-ai-settings-section="openai"]')?.hidden).toBe(true);

    await controller.focusSettings("routing");
    expect(document.getElementById("ai-settings-title")?.textContent).toBe("AI Task Routing");
    expect(document.querySelector<HTMLElement>('[data-ai-settings-section="routing"]')?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('[data-ai-settings-section="gemini"]')?.hidden).toBe(true);
  });

  it("renders local capability packs and installs SAM with its dependency plan", async () => {
    const qwen = {
      schemaVersion: 2,
      id: "qwen-pack",
      version: "qwen-v1",
      families: ["captioning", "text-replacement"] as const,
      model: "Qwen3-VL",
      dependencies: [],
      provenance: "Official Qwen model with pinned llama.cpp runtime.",
      artifacts: [{ kind: "model" as const, installMethod: "raw" as const, fileName: "qwen.gguf", url: "https://example.test/qwen", sha256: "a".repeat(64), sizeBytes: 1_000, licenseId: "qwen" }],
      licenses: [{ id: "qwen", name: "Qwen Apache License", spdxId: "Apache-2.0", url: "https://example.test/qwen-license", requiresAcceptance: false }],
    };
    const sam = {
      schemaVersion: 2,
      id: "sam-pack",
      version: "sam-v1",
      families: ["segmentation"] as const,
      model: "SAM 2.1",
      dependencies: ["qwen-pack"],
      provenance: "Pinned SAM ONNX conversion.",
      artifacts: [{ kind: "model" as const, installMethod: "raw" as const, fileName: "sam.onnx", url: "https://example.test/sam", sha256: "b".repeat(64), sizeBytes: 500, licenseId: "sam" }],
      licenses: [{ id: "sam", name: "SAM Apache License", spdxId: "Apache-2.0", url: "https://example.test/sam-license", requiresAcceptance: false }],
    };
    capabilityPackMocks.listLocalCapabilityPackCatalog.mockResolvedValueOnce([qwen, sam]);
    capabilityPackMocks.getLocalAiCapabilities.mockResolvedValueOnce([
      { family: "segmentation", ready: false, installedPackId: null, model: null, installablePackIds: ["sam-pack"] },
      { family: "captioning", ready: false, installedPackId: null, model: null, installablePackIds: ["qwen-pack"] },
      { family: "text-replacement", ready: false, installedPackId: null, model: null, installablePackIds: ["qwen-pack"] },
    ]);
    let finishInstall!: (value: unknown[]) => void;
    capabilityPackMocks.installLocalCapabilityPackWithDependencies.mockImplementationOnce(() => new Promise((resolve) => { finishInstall = resolve; }));
    document.body.insertAdjacentHTML("beforeend", `
      <div id="ai-local-capabilities-summary"></div>
      <div id="ai-local-capability-packs-status"></div>
      <div id="ai-local-capability-packs-list"></div>
      <div id="ai-provider-local-stable-diffusion-cpp-secret-status"></div>
      <div id="ai-provider-local-stable-diffusion-cpp-status"></div>
    `);
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.ai.providers["local-ai"].backend = "vulkan";
    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.bind();
    await vi.waitFor(() => expect(document.querySelectorAll("[data-local-capability-pack-id]")).toHaveLength(2));

    const rows = document.getElementById("ai-local-capability-packs-list")!;
    expect(rows.textContent).toContain("Qwen VLM");
    expect(rows.textContent).toContain("SAM segmentation");
    expect(Array.from(rows.querySelectorAll(".ai-model-task-badges .badge")).map((badge) => badge.textContent)).toEqual([
      "Captioning",
      "Text Replacement",
      "Segmentation",
    ]);
    expect(rows.textContent).toContain("1.5 KB including dependencies");
    expect(rows.textContent).toContain("Pinned SAM ONNX conversion.");
    expect(rows.querySelector<HTMLAnchorElement>('a[href="https://example.test/sam-license"]')?.textContent).toContain("SAM Apache License");
    const providerStatus = document.getElementById("ai-provider-local-stable-diffusion-cpp-status")?.textContent;
    expect(providerStatus).toContain("Generation: setup required");
    expect(providerStatus).toContain("Inpainting: setup required");
    expect(providerStatus).toContain("Enhancement: setup required");
    expect(providerStatus).toContain("Segmentation: setup required");
    expect(providerStatus).toContain("Captioning: setup required");
    expect(providerStatus).toContain("Text Replacement: setup required");

    rows.querySelector<HTMLButtonElement>('[data-local-capability-install="sam-pack"]')!.click();
    await vi.waitFor(() => expect(capabilityPackMocks.installLocalCapabilityPackWithDependencies).toHaveBeenCalled());
    expect(Array.from(rows.querySelectorAll<HTMLButtonElement>("button")).every((button) => button.disabled)).toBe(true);
    expect(document.getElementById("ai-local-capability-packs-status")?.textContent).toContain("Installing");
    eventMocks.listeners.get("local-ai-capability-pack-install-progress")?.({
      payload: {
        packId: "qwen-pack",
        artifactFileName: "qwen.gguf",
        downloaded: 500,
        total: 1_000,
        status: "downloading",
      },
    });
    const qwenProgress = rows.querySelector<HTMLElement>('[data-local-capability-pack-id="qwen-pack"] .progress-bar');
    expect(qwenProgress?.getAttribute("aria-valuenow")).toBe("50");
    expect(rows.textContent).toContain("Downloading qwen.gguf · 50%");
    expect(capabilityPackMocks.installLocalCapabilityPackWithDependencies).toHaveBeenCalledWith(expect.objectContaining({
      packId: "sam-pack",
      backend: "vulkan",
      licenseAccepted: false,
      catalog: [qwen, sam],
    }));
    finishInstall([]);
    await vi.waitFor(() => expect(document.getElementById("ai-local-capability-packs-status")?.textContent).toContain("complete"));
    expect(rows.querySelector(".progress-bar")).toBeNull();
  });

  it("treats a successful native save as authoritative and updates the status label", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.ai.providers["openai-compatible"].enabled = true;
    let persistedSettings: VisionSettings = settings;
    const showToast = vi.fn();

    const hasSecretMock = secureStoreMocks.hasAiProviderSecret.mockImplementation(async () => false);
    const getSecretMock = secureStoreMocks.getAiProviderSecret.mockImplementation(async () => null);

    const controller = createAiController({
      getSettings: () => persistedSettings,
      persistSettings: async (next) => {
        persistedSettings = next;
      },
      showToast,
      log: vi.fn(),
    });

    controller.bind();
    await Promise.resolve();

    const input = document.getElementById("ai-provider-openai-compatible-secret") as HTMLInputElement;
    input.value = "test-secret";

    const button = document.getElementById("ai-provider-openai-compatible-save-secret-btn") as HTMLButtonElement;
    button.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(secureStoreMocks.storeAiProviderSecret).toHaveBeenCalledWith("openai-compatible", "test-secret");
    expect(hasSecretMock).toHaveBeenCalledTimes(2);
    expect(getSecretMock).not.toHaveBeenCalled();
    expect(input.value).toBe("");
    expect(document.getElementById("ai-provider-openai-compatible-secret-status")?.textContent).toBe(
      "API key stored securely.",
    );
    expect(showToast).toHaveBeenCalledWith("AI key stored securely.", "success");
  });

  it("shows an error toast and refreshes credential status when save fails", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.ai.providers["openai-compatible"].enabled = true;
    let persistedSettings: VisionSettings = settings;
    const showToast = vi.fn();

    secureStoreMocks.storeAiProviderSecret.mockRejectedValueOnce(new Error("Store write failed"));
    secureStoreMocks.hasAiProviderSecret.mockResolvedValue(false);

    const controller = createAiController({
      getSettings: () => persistedSettings,
      persistSettings: async (next) => {
        persistedSettings = next;
      },
      showToast,
      log: vi.fn(),
    });

    controller.bind();
    await Promise.resolve();

    const input = document.getElementById("ai-provider-openai-compatible-secret") as HTMLInputElement;
    input.value = "sk-test";

    const button = document.getElementById("ai-provider-openai-compatible-save-secret-btn") as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        expect.stringContaining("Failed to store AI key"),
        "error",
      );
    });
    expect(secureStoreMocks.hasAiProviderSecret).toHaveBeenCalled();
    expect(input.value).toBe("sk-test");
  });

  it("clears the stored secret, refreshes status, and shows info toast", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.ai.providers["openai-compatible"].enabled = true;
    let persistedSettings: VisionSettings = settings;
    const showToast = vi.fn();

    secureStoreMocks.hasAiProviderSecret.mockResolvedValue(false);

    const controller = createAiController({
      getSettings: () => persistedSettings,
      persistSettings: async (next) => {
        persistedSettings = next;
      },
      showToast,
      log: vi.fn(),
    });

    controller.bind();
    await Promise.resolve();

    const button = document.getElementById("ai-provider-openai-compatible-clear-secret-btn") as HTMLButtonElement;
    button.click();
    await vi.waitFor(() => {
      expect(showToast).toHaveBeenCalledWith("Stored AI key cleared.", "info");
    });
    expect(secureStoreMocks.clearAiProviderSecret).toHaveBeenCalledWith("openai-compatible");
  });

  describe("model dropdown (P4.5)", () => {
    async function createControllerWithDefaults(settingsOverrides?: (s: VisionSettings) => void) {
      const { createAiController } = await import("./controller");
      const settings = getDefaultSettings();
      if (settingsOverrides) settingsOverrides(settings);
      let persistedSettings: VisionSettings = settings;
      const controller = createAiController({
        getSettings: () => persistedSettings,
        persistSettings: async (next) => { persistedSettings = next; },
        showToast: vi.fn(),
        log: vi.fn(),
      });
      controller.bind();
      controller.render();
      return { controller, getSettings: () => persistedSettings };
    }

    it("renders a <select> for preferred model (not an <input>)", async () => {
      await createControllerWithDefaults();
      const grid = document.getElementById("ai-routing-grid")!;
      const modelSelects = grid.querySelectorAll<HTMLSelectElement>("select[data-ai-route-field='model']");
      const modelInputs = grid.querySelectorAll<HTMLInputElement>("input[data-ai-route-field='model']");
      expect(modelSelects.length).toBeGreaterThan(0);
      expect(modelInputs.length).toBe(0);
    });

    it("includes 'Auto (default)' as the first option with empty value", async () => {
      await createControllerWithDefaults();
      const grid = document.getElementById("ai-routing-grid")!;
      const modelSelect = grid.querySelector<HTMLSelectElement>("select[data-ai-route-field='model']")!;
      const firstOption = modelSelect.options[0];
      expect(firstOption.value).toBe("");
      expect(firstOption.textContent).toBe("Auto (default)");
    });

    it("populates options from discovered models", async () => {
      const models: DiscoveredModel[] = [
        { id: "gpt-4o", displayName: "GPT-4o", providerId: "openai-compatible", capabilities: ["segmentation", "captioning"] },
        { id: "gpt-4.1-mini", displayName: "GPT-4.1 Mini", providerId: "openai-compatible", capabilities: ["segmentation", "captioning"] },
      ];
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:segmentation", models);

      await createControllerWithDefaults();
      const grid = document.getElementById("ai-routing-grid")!;
      const segmentationSelect = grid.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='segmentation'][data-ai-route-field='model']",
      )!;

      const optionValues = Array.from(segmentationSelect.options).map((o) => o.value);
      expect(optionValues).toContain("");
      expect(optionValues).toContain("gpt-4o");
      expect(optionValues).toContain("gpt-4.1-mini");

      const gpt4oOption = Array.from(segmentationSelect.options).find((o) => o.value === "gpt-4o")!;
      expect(gpt4oOption.textContent).toBe("GPT-4o");
    });

    it("shows discovered OpenAI image models for all OpenAI-supported task families", async () => {
      const imageModels: DiscoveredModel[] = [
        { id: "gpt-image-2", displayName: "GPT Image", providerId: "openai-compatible", capabilities: ["generation", "segmentation", "inpainting", "enhancement", "captioning", "text-replacement"] },
      ];
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:generation", imageModels);
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:segmentation", imageModels);
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:inpainting", imageModels);
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:enhancement", imageModels);
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:captioning", imageModels);
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:text-replacement", imageModels);

      await createControllerWithDefaults((settings) => {
        settings.ai.routing.generation.primaryProviderId = "openai-compatible";
        settings.ai.routing.segmentation.primaryProviderId = "openai-compatible";
        settings.ai.routing.inpainting.primaryProviderId = "openai-compatible";
        settings.ai.routing.enhancement.primaryProviderId = "openai-compatible";
        settings.ai.routing.captioning.primaryProviderId = "openai-compatible";
        settings.ai.routing["text-replacement"].primaryProviderId = "openai-compatible";
      });

      const grid = document.getElementById("ai-routing-grid")!;
      for (const family of ["generation", "segmentation", "inpainting", "enhancement", "captioning", "text-replacement"] as const) {
        const select = grid.querySelector<HTMLSelectElement>(
          `select[data-ai-route-family='${family}'][data-ai-route-field='model']`,
        )!;
        expect(Array.from(select.options).map((option) => option.value)).toContain("gpt-image-2");
      }
    });

    it("preserves current preferred model as a custom option when not in discovered list", async () => {
      await createControllerWithDefaults((s) => {
        s.ai.routing.segmentation.preferredModel = "my-custom-model";
      });

      const grid = document.getElementById("ai-routing-grid")!;
      const segmentationSelect = grid.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='segmentation'][data-ai-route-field='model']",
      )!;

      const customOption = Array.from(segmentationSelect.options).find((o) => o.value === "my-custom-model");
      expect(customOption).toBeDefined();
      expect(customOption!.textContent).toBe("my-custom-model (custom)");
      expect(segmentationSelect.value).toBe("my-custom-model");
    });

    it("does not add a custom option when preferred model matches a discovered model", async () => {
      const models: DiscoveredModel[] = [
        { id: "gpt-4.1-mini", displayName: "GPT-4.1 Mini", providerId: "openai-compatible", capabilities: ["segmentation"] },
      ];
      modelDiscoveryMocks.modelsForFamily.set("openai-compatible:segmentation", models);

      await createControllerWithDefaults((s) => {
        s.ai.routing.segmentation.preferredModel = "gpt-4.1-mini";
      });

      const grid = document.getElementById("ai-routing-grid")!;
      const segmentationSelect = grid.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='segmentation'][data-ai-route-field='model']",
      )!;

      const customOptions = Array.from(segmentationSelect.options).filter((o) =>
        o.textContent?.includes("(custom)"),
      );
      expect(customOptions.length).toBe(0);
      expect(segmentationSelect.value).toBe("gpt-4.1-mini");
    });

    it("does not add a custom option when preferred model is empty", async () => {
      await createControllerWithDefaults((s) => {
        s.ai.routing.segmentation.preferredModel = "";
      });

      const grid = document.getElementById("ai-routing-grid")!;
      const segmentationSelect = grid.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='segmentation'][data-ai-route-field='model']",
      )!;

      const customOptions = Array.from(segmentationSelect.options).filter((o) =>
        o.textContent?.includes("(custom)"),
      );
      expect(customOptions.length).toBe(0);
      expect(segmentationSelect.value).toBe("");
    });

    it("renders one model <select> per task family", async () => {
      await createControllerWithDefaults();
      const grid = document.getElementById("ai-routing-grid")!;
      const modelSelects = grid.querySelectorAll<HTMLSelectElement>("select[data-ai-route-field='model']");
      // 6 families: segmentation, inpainting, enhancement, generation, captioning, text-replacement
      expect(modelSelects.length).toBe(6);
    });

    it("offers enabled composite local AI for every task family", async () => {
      await createControllerWithDefaults((settings) => {
        settings.ai.providers["local-ai"].enabled = true;
      });
      const grid = document.getElementById("ai-routing-grid")!;
      const generation = grid.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='generation'][data-ai-route-field='primary']",
      )!;
      const segmentation = grid.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='segmentation'][data-ai-route-field='primary']",
      )!;

      const localGeneration = Array.from(generation.options).find((option) => option.value === "local-ai");
      const localSegmentation = Array.from(segmentation.options).find((option) => option.value === "local-ai");
      expect(localGeneration).toBeDefined();
      expect(localGeneration?.disabled).toBe(false);
      expect(localGeneration?.textContent).toBe("Local AI");
      expect(localSegmentation?.disabled).toBe(false);
      expect(localSegmentation?.textContent).toBe("Local AI");
    });

    it("discovers local models after selecting the local route provider", async () => {
      await createControllerWithDefaults((settings) => {
        settings.ai.providers["local-ai"].enabled = true;
      });
      vi.mocked(modelDiscoveryMocks.service.discoverModels).mockClear();
      const select = document.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='generation'][data-ai-route-field='primary']",
      )!;

      select.value = "local-ai";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();

      expect(modelDiscoveryMocks.service.discoverModels).toHaveBeenCalledWith("local-ai");
    });

    it("resets to Auto when switching to a provider without a remembered model", async () => {
      await createControllerWithDefaults((settings) => {
        settings.ai.providers["local-ai"].enabled = true;
        settings.ai.routing.generation.primaryProviderId = "openai-compatible";
        settings.ai.routing.generation.preferredModel = "gpt-image-1";
      });
      const providerSelect = document.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='generation'][data-ai-route-field='primary']",
      )!;

      providerSelect.value = "local-ai";
      providerSelect.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      const modelSelect = document.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='generation'][data-ai-route-field='model']",
      )!;
      expect(modelSelect.value).toBe("");
    });

    it("restores the last model selected for a provider", async () => {
      modelDiscoveryMocks.modelsForFamily.set("local-ai:generation", [{
        id: "C:/models/z-image.gguf",
        displayName: "Z-Image (local)",
        providerId: "local-ai",
        capabilities: ["generation", "inpainting", "enhancement"],
      }]);
      await createControllerWithDefaults((settings) => {
        settings.ai.providers["local-ai"].enabled = true;
      });

      const changeProvider = async (providerId: string) => {
        const select = document.querySelector<HTMLSelectElement>(
          "select[data-ai-route-family='generation'][data-ai-route-field='primary']",
        )!;
        select.value = providerId;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      };
      await changeProvider("local-ai");
      const localModel = document.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='generation'][data-ai-route-field='model']",
      )!;
      localModel.value = "C:/models/z-image.gguf";
      localModel.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
      await changeProvider("openai-compatible");
      await changeProvider("local-ai");

      expect(document.querySelector<HTMLSelectElement>(
        "select[data-ai-route-family='generation'][data-ai-route-field='model']",
      )?.value).toBe("C:/models/z-image.gguf");
    });

    it("exposes discoverModels on the controller interface", async () => {
      const { controller } = await createControllerWithDefaults();
      expect(typeof controller.discoverModels).toBe("function");
    });
  });

  it("shows inspect button only for task jobs when debug logging is enabled", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.debugLoggingEnabled = true;

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.render();
    controller.queueTask({
      task: { id: "inspect-1", family: "generation", prompt: "goblin" },
      inspection: { request: { prompt: "goblin", assets: [] } },
    }, "Run generation");
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelector('[data-ai-job-action="inspect"]')).not.toBeNull();
  });

  it("hides inspect button when debug logging is disabled", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.render();
    controller.queueTask({
      task: { id: "inspect-2", family: "generation", prompt: "goblin" },
      inspection: { request: { prompt: "goblin", assets: [] } },
    }, "Run generation");
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelector('[data-ai-job-action="inspect"]')).toBeNull();
  });

  it("opens inspection modal from inspect button without breaking retry or cancel wiring", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.debugLoggingEnabled = true;

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.bind();
    controller.render();
    controller.queueTask({
      task: { id: "inspect-3", family: "generation", prompt: "goblin" },
      inspection: { request: { prompt: "goblin", assets: [] } },
    }, "Run generation");
    await Promise.resolve();
    await Promise.resolve();

    (document.querySelector('[data-ai-job-action="inspect"]') as HTMLButtonElement).click();
    expect(inspectionModalMocks.openAiJobInspectionModal).toHaveBeenCalled();
  });

  it("passes provider and model inspection metadata into the inspect modal", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.debugLoggingEnabled = true;

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.bind();
    controller.render();
    controller.queueTask({
      task: {
        id: "inspect-4",
        family: "captioning",
        prompt: "Describe image",
        input: { image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,AAAA" } },
      },
      inspection: { request: { prompt: "Describe image", assets: [] } },
    }, "Caption image");
    await Promise.resolve();
    await Promise.resolve();

    (document.querySelector('[data-ai-job-action="inspect"]') as HTMLButtonElement).click();

    expect(inspectionModalMocks.openAiJobInspectionModal).toHaveBeenCalledWith(
      "Caption image",
      expect.objectContaining({
        providerId: expect.any(String),
      }),
      expect.any(Array),
    );
  });

  it("passes planned provider and model into inspect while the job is still loading", async () => {
    const { createAiController } = await import("./controller");
    const settings = getDefaultSettings();
    settings.debugLoggingEnabled = true;
    settings.ai.routing.generation.primaryProviderId = "gemini";
    settings.ai.routing.generation.preferredModel = "gemini-2.5-flash-image";

    const controller = createAiController({
      getSettings: () => settings,
      persistSettings: async () => {},
      showToast: vi.fn(),
      log: vi.fn(),
    });

    controller.bind();
    controller.render();
    controller.queueTask({
      task: { id: "inspect-5", family: "generation", prompt: "goblin" },
      inspection: { request: { prompt: "goblin", assets: [] } },
    }, "Run generation");

    (document.querySelector('[data-ai-job-action="inspect"]') as HTMLButtonElement).click();

    expect(inspectionModalMocks.openAiJobInspectionModal).toHaveBeenCalledWith(
      "Run generation",
      expect.objectContaining({
        providerId: "gemini",
        model: "gemini-2.5-flash-image",
      }),
      expect.any(Array),
    );
  });
});
