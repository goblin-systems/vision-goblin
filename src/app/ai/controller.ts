import { applyIcons, openModal } from "@goblin-systems/goblin-design-system";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { byId } from "../dom";
import { AI_PROVIDER_IDS, type AiProviderId, type LocalImageBackend } from "./config";
import { clearAiProviderSecret, getAiProviderSecret, hasAiProviderSecret, storeAiProviderSecret } from "./secureStore";
import { createAiJobQueue, type AiJobQueue, type AiJobRecord } from "./jobQueue";
import { createAiPlatformRuntime, type AiPlatformRuntime, type AiRuntimeTaskRequest } from "./runtime";
import { AI_TASK_FAMILIES, type AiTask, type AiTaskFamily } from "./types";
import type { VisionSettings } from "../../settings";
import { createCredentialStatusStore } from "./credentialStatus";
import { createModelDiscoveryService, type ModelDiscoveryService } from "./modelDiscovery";
import { openAiJobInspectionModal } from "./inspectionModal";
import {
  cancelLocalImageModelDownload,
  downloadLocalImageModel,
  listLocalImageModels,
  type LocalImageDownloadProgress,
  type LocalImageModelInfo,
  type LocalImageModelKind,
} from "./localImageModels";
import {
  getLocalImageRuntimeStatus,
  installLocalImageRuntime,
  type LocalImageRuntimeStatus,
} from "./localImageRuntime";
import {
  buildCapabilityPackInstallPlan,
  capabilityPackDownloadSize,
  getLocalAiCapabilities,
  installLocalCapabilityPackWithDependencies,
  listLocalCapabilityPackCatalog,
  type LocalAiCapabilityStatus,
  type LocalCapabilityPackManifest,
} from "./localCapabilityPacks";

interface LocalCapabilityInstallProgress {
  packId: string;
  artifactFileName: string;
  downloaded: number;
  total: number;
  status: "downloading" | "done" | "error";
}

export type AiSettingsSection = "openai" | "gemini" | "local-ai" | "routing";

export interface AiControllerDeps {
  getSettings: () => VisionSettings;
  persistSettings: (next: VisionSettings, message?: string) => Promise<void>;
  showToast: (message: string, variant?: "success" | "error" | "info") => void;
  log: (message: string, level?: "INFO" | "WARN" | "ERROR") => void;
}

export interface AiController {
  bind(): void;
  render(): void;
  focusSettings(section?: AiSettingsSection): Promise<void>;
  focusJobs(): Promise<void>;
  subscribeJobs(listener: () => void): () => void;
  getJob(jobId: string): AiJobRecord | null;
  queueTask<TTask extends AiTask>(request: AiRuntimeTaskRequest<TTask>, title: string): AiJobRecord;
  queueValidation(providerId: AiProviderId): AiJobRecord;
  discoverModels(providerId: AiProviderId): Promise<void>;
}

export function createAiController(deps: AiControllerDeps): AiController {
  const runtime: AiPlatformRuntime = createAiPlatformRuntime({
    getSettings: () => deps.getSettings().ai,
    getProviderSecret: async (providerId) => {
      return getAiProviderSecret(providerId);
    },
    localImageInvoke: invoke,
    log: deps.log,
  });
  const queue: AiJobQueue = createAiJobQueue(runtime);
  const credentialStatus = createCredentialStatusStore({
    loadStatus: async (providerId) => {
      const provider = runtime.listProviders().find((item) => item.id === providerId);
      return provider?.requiresSecureKey === false ? true : await hasAiProviderSecret(providerId);
    },
    onChange: () => render(),
    log: deps.log,
  });
  const discovery: ModelDiscoveryService = createModelDiscoveryService({
    getSettings: () => deps.getSettings().ai,
    getProviderSecret: async (providerId) => getAiProviderSecret(providerId),
    log: deps.log,
  });

  /** Tracks provider IDs whose completed validations have already triggered discovery. */
  const discoveryTriggeredForValidation = new Set<string>();
  const localModelDownloadIds = new Set<string>();
  const localModelDownloadProgress = new Map<string, LocalImageDownloadProgress>();
  let localModels: LocalImageModelInfo[] = [];
  let localRuntimeStatus: LocalImageRuntimeStatus | null = null;
  let localRuntimeInstalling = false;
  let localCapabilityCatalog: LocalCapabilityPackManifest[] = [];
  let localCapabilities: LocalAiCapabilityStatus[] | null = null;
  let localCapabilityInstallingPackId: string | null = null;
  const localCapabilityInstallProgress = new Map<string, LocalCapabilityInstallProgress>();
  let localCapabilityStatusMessage = "Checking local AI capabilities...";

  queue.subscribe(() => {
    render();
    for (const job of queue.listJobs()) {
      if (job.kind === "validation" && job.status === "completed" && job.providerId) {
        const key = job.id;
        if (!discoveryTriggeredForValidation.has(key)) {
          discoveryTriggeredForValidation.add(key);
          void triggerDiscovery(job.providerId as AiProviderId);
        }
      }
    }
  });

  async function triggerDiscovery(providerId: AiProviderId): Promise<void> {
    discovery.clearCache(providerId);
    await discovery.discoverModels(providerId);
    render();
  }

  function getLatestValidation(providerId: AiProviderId): AiJobRecord | null {
    return queue.listJobs().find((job) => job.kind === "validation" && job.providerId === providerId) ?? null;
  }

  function buildProviderOption(providerId: AiProviderId, family: AiTask["family"]): HTMLOptionElement {
    const option = document.createElement("option");
    const provider = runtime.listProviders().find((item) => item.id === providerId);
    const enabled = deps.getSettings().ai.providers[providerId].enabled;
    const supported = !!provider?.supportedFamilies.includes(family);
    option.value = providerId;
    option.textContent = `${provider?.displayName ?? providerId}${supported ? "" : " (unsupported)"}${enabled ? "" : " (disabled)"}`;
    option.disabled = !supported;
    return option;
  }

  function renderRoutingGrid() {
    const settings = deps.getSettings().ai;
    const grid = byId<HTMLElement>("ai-routing-grid");
    grid.innerHTML = "";

    for (const family of AI_TASK_FAMILIES) {
      const row = document.createElement("div");
      row.className = "ai-route-row";

      const copy = document.createElement("div");
      copy.className = "ai-route-copy";
      const title = document.createElement("strong");
      title.textContent = titleCaseFamily(family);
      const hint = document.createElement("span");
      hint.textContent = "Provider and model preference for this task family.";
      copy.append(title, hint);
      row.appendChild(copy);

      const primaryField = document.createElement("label");
      primaryField.className = "field-block";
      primaryField.innerHTML = "<span>Provider</span>";
      const primarySelect = document.createElement("select");
      primarySelect.dataset.aiRouteFamily = family;
      primarySelect.dataset.aiRouteField = "primary";
      AI_PROVIDER_IDS
        .filter((providerId) => runtime.listProviders().find((provider) => provider.id === providerId)?.supportedFamilies.includes(family))
        .forEach((providerId) => primarySelect.appendChild(buildProviderOption(providerId, family)));
      primarySelect.value = settings.routing[family].primaryProviderId;
      primaryField.appendChild(primarySelect);
      row.appendChild(primaryField);

      const modelField = document.createElement("label");
      modelField.className = "field-block";
      modelField.innerHTML = "<span>Preferred model</span>";
      const modelSelect = document.createElement("select");
      modelSelect.dataset.aiRouteFamily = family;
      modelSelect.dataset.aiRouteField = "model";

      const autoOption = document.createElement("option");
      autoOption.value = "";
      autoOption.textContent = "Auto (default)";
      modelSelect.appendChild(autoOption);

      const primaryProviderId = settings.routing[family].primaryProviderId;
      const discoveredModels = discovery.getModelsForFamily(primaryProviderId, family as AiTaskFamily);
      const currentPreferredModel = settings.routing[family].preferredModel;

      for (const model of discoveredModels) {
        const option = document.createElement("option");
        option.value = model.id;
        option.textContent = model.displayName !== model.id ? model.displayName : model.id;
        modelSelect.appendChild(option);
      }

      if (currentPreferredModel && !discoveredModels.some((model) => model.id === currentPreferredModel)) {
        const customOption = document.createElement("option");
        customOption.value = currentPreferredModel;
        customOption.textContent = `${currentPreferredModel} (custom)`;
        modelSelect.appendChild(customOption);
      }

      modelSelect.value = currentPreferredModel;
      modelField.appendChild(modelSelect);
      row.appendChild(modelField);

      grid.appendChild(row);
    }
  }

  function renderProviderStatuses() {
    for (const providerId of AI_PROVIDER_IDS) {
      const domProviderId = providerDomId(providerId);
      if (!document.getElementById(`ai-provider-${domProviderId}-status`)) {
        continue;
      }
      const provider = runtime.listProviders().find((item) => item.id === providerId);
      if (provider?.requiresSecureKey === false) {
        byId<HTMLElement>(`ai-provider-${domProviderId}-secret-status`).textContent = "No API key required.";
        byId<HTMLElement>(`ai-provider-${domProviderId}-status`).textContent = providerId === "local-ai"
          ? localProviderReadinessText()
          : getLatestValidation(providerId)?.message ?? "Not checked yet.";
        continue;
      }
      const credentialStored = credentialStatus.get(providerId);
      const credentialHint = credentialStored === undefined
        ? "Checking secure storage..."
        : credentialStored
          ? "API key stored securely."
          : "No key stored.";
      byId<HTMLElement>(`ai-provider-${domProviderId}-secret-status`).textContent = credentialHint;

      const validation = getLatestValidation(providerId);
      const statusEl = byId<HTMLElement>(`ai-provider-${domProviderId}-status`);
      if (!validation) {
        statusEl.textContent = "Not checked yet.";
        continue;
      }

      const timestamp = new Date(validation.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      statusEl.textContent = `${validation.message} (${timestamp})`;
    }
  }

  function renderSettingsSurface() {
    const settings = deps.getSettings().ai;
    byId<HTMLInputElement>("ai-show-estimated-costs-checkbox").checked = settings.showEstimatedCosts;
    for (const providerId of AI_PROVIDER_IDS) {
      const domProviderId = providerDomId(providerId);
      if (!document.getElementById(`ai-provider-${domProviderId}-enabled`)) {
        continue;
      }
      byId<HTMLInputElement>(`ai-provider-${domProviderId}-enabled`).checked = settings.providers[providerId].enabled;
      byId<HTMLInputElement>(`ai-provider-${domProviderId}-endpoint`).value = settings.providers[providerId].endpoint;
    }
    if (document.getElementById("ai-provider-local-stable-diffusion-cpp-extra-args")) {
      const local = settings.providers["local-ai"];
      byId<HTMLInputElement>("ai-provider-local-stable-diffusion-cpp-executable-path").value = local.executablePath ?? "";
      byId<HTMLSelectElement>("ai-provider-local-stable-diffusion-cpp-backend").value = local.backend ?? "auto";
      byId<HTMLInputElement>("ai-provider-local-stable-diffusion-cpp-extra-args").value = local.extraArgs ?? "";
      renderLocalModelSelectionSummary();
      renderLocalModelsList();
      renderLocalRuntimeStatus();
      renderLocalCapabilityPacks();
    }
    renderRoutingGrid();
    renderProviderStatuses();
  }

  function renderJobsSurface() {
    const jobs = queue.listJobs();
    const summary = byId<HTMLElement>("ai-jobs-summary");
    const list = byId<HTMLElement>("ai-jobs-list");
    const statusBtn = byId<HTMLButtonElement>("ai-jobs-status-btn");
    const running = jobs.filter((job) => job.status === "running").length;
    const pending = jobs.filter((job) => job.status === "pending").length;
    const failed = jobs.filter((job) => job.status === "failed").length;
    const hasActiveStatus = running > 0 || pending > 0 || failed > 0;
    const summaryText = hasActiveStatus
      ? `AI ${running ? `${running} running` : "idle"}${pending ? `, ${pending} queued` : ""}${failed ? `, ${failed} failed` : ""}.`
      : "AI idle";
    summary.textContent = summaryText;
    const { label, spinner } = ensureJobsStatusButtonContent(statusBtn);
    label.textContent = summaryText;
    statusBtn.classList.toggle("is-loading", hasActiveStatus);
    statusBtn.setAttribute("aria-busy", hasActiveStatus ? "true" : "false");
    spinner.hidden = !hasActiveStatus;

    list.innerHTML = "";
    if (jobs.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ai-jobs-empty";
      empty.textContent = "No AI jobs yet.";
      list.appendChild(empty);
      return;
    }

    for (const job of jobs.slice(0, 8)) {
      const row = document.createElement("div");
      row.className = "history-row ai-job-row";

      const top = document.createElement("div");
      top.className = "layer-row-top";
      const title = document.createElement("strong");
      title.textContent = job.title;
      const badge = document.createElement("span");
      badge.className = "badge default ai-job-status";
      badge.textContent = job.status;
      top.append(title, badge);

      const meta = document.createElement("div");
      meta.className = "ai-job-meta";
      const detail = document.createElement("span");
      detail.className = "ai-job-note";
      detail.textContent = [
        job.family ? titleCaseFamily(job.family) : null,
        job.providerId ? titleCaseFamily(job.providerId.replace("-", " ")) : null,
        job.attemptedProviderIds.length ? `Tried ${job.attemptedProviderIds.join(" -> ")}` : null,
      ].filter(Boolean).join(" - ") || "Queued platform task";
      meta.appendChild(detail);

      const message = document.createElement("div");
      message.className = "ai-job-note";
      message.textContent = job.message;

      const notes = document.createElement("div");
      notes.className = "ai-job-meta";
      if (job.degradedMessage) {
        const degraded = document.createElement("span");
        degraded.className = "ai-job-note";
        degraded.textContent = job.degradedMessage;
        notes.appendChild(degraded);
      }
      if (job.estimatedCostMessage) {
        const cost = document.createElement("span");
        cost.className = "ai-job-note";
        cost.textContent = job.estimatedCostMessage;
        notes.appendChild(cost);
      }

      const actions = document.createElement("div");
      actions.className = "ai-job-actions";
      if (shouldShowInspectButton(job)) {
        actions.appendChild(buildJobActionButton(job.id, "inspect", "Inspect", "info"));
      }
      if (job.canCancel) {
        actions.appendChild(buildJobActionButton(job.id, "cancel", "Cancel", "square"));
      }
      if (job.canRetry) {
        actions.appendChild(buildJobActionButton(job.id, "retry", "Retry", "rotate-ccw"));
      }

      row.append(top, meta, message);
      if (notes.childElementCount > 0) {
        row.appendChild(notes);
      }
      if (actions.childElementCount > 0) {
        row.appendChild(actions);
      }
      list.appendChild(row);
    }
  }

  function buildJobActionButton(jobId: string, action: "cancel" | "retry" | "inspect", label: string, icon: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-btn slim-btn";
    button.dataset.aiJobId = jobId;
    button.dataset.aiJobAction = action;
    button.innerHTML = `<i data-lucide="${icon}"></i><span>${label}</span>`;
    return button;
  }

  function shouldShowInspectButton(job: AiJobRecord): boolean {
    return deps.getSettings().debugLoggingEnabled && job.kind === "task" && !!job.inspection && job.family !== undefined;
  }

  function ensureJobsStatusButtonContent(button: HTMLButtonElement) {
    let label = button.querySelector<HTMLSpanElement>("[data-ai-jobs-status-label]");
    if (!label) {
      label = button.querySelector<HTMLSpanElement>("span:not(.btn-spinner)") ?? document.createElement("span");
      label.dataset.aiJobsStatusLabel = "true";
      if (!label.parentElement) {
        button.appendChild(label);
      }
    }

    let spinner = button.querySelector<HTMLSpanElement>("[data-ai-jobs-status-spinner]");
    if (!spinner) {
      spinner = document.createElement("span");
      spinner.className = "btn-spinner";
      spinner.dataset.aiJobsStatusSpinner = "true";
      spinner.setAttribute("aria-hidden", "true");
      button.appendChild(spinner);
    }

    if (spinner.previousElementSibling !== label) {
      label.insertAdjacentElement("afterend", spinner);
    }

    return { label, spinner };
  }

  async function updateAiSettings(updater: (current: VisionSettings["ai"]) => VisionSettings["ai"], message?: string) {
    const next = updater(deps.getSettings().ai);
    await deps.persistSettings({ ...deps.getSettings(), ai: next }, message);
    render();
  }

  async function handleRouteFieldChange(target: HTMLElement) {
    const family = target.dataset.aiRouteFamily as AiTask["family"] | undefined;
    const field = target.dataset.aiRouteField;
    if (!family || !field) {
      return;
    }

    let selectedProviderId: AiProviderId | null = null;
    await updateAiSettings((current) => {
      const next = structuredClone(current);
      if (field === "primary" && target instanceof HTMLSelectElement) {
        selectedProviderId = target.value as AiProviderId;
        const route = next.routing[family];
        route.preferredModels[route.primaryProviderId] = route.preferredModel;
        route.primaryProviderId = selectedProviderId;
        route.preferredModel = route.preferredModels[selectedProviderId] ?? "";
        next.routing[family].fallbackProviderIds = next.routing[family].fallbackProviderIds.filter(
          (providerId) => providerId !== next.routing[family].primaryProviderId,
        );
      }
      if (field === "model" && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
        next.routing[family].preferredModel = target.value;
        next.routing[family].preferredModels[next.routing[family].primaryProviderId] = target.value;
      }
      return next;
    });
    if (selectedProviderId) {
      await triggerDiscovery(selectedProviderId);
    }
  }

  async function saveProviderSecret(providerId: AiProviderId) {
    const input = byId<HTMLInputElement>(`ai-provider-${providerId}-secret`);
    const value = input.value.trim();
    if (!value) {
      deps.showToast("Enter an API key before saving it.", "error");
      return;
    }

    try {
      await storeAiProviderSecret(providerId, value);
      credentialStatus.set(providerId, true);
      input.value = "";
      deps.showToast("AI key stored securely.", "success");
    } catch (error) {
      deps.log(`Failed to store AI credential: ${toErrorMessage(error)}`, "ERROR");
      await credentialStatus.refresh(providerId);
      deps.showToast(`Failed to store AI key: ${toErrorMessage(error)}`, "error");
    }
  }

  async function clearProviderSecret(providerId: AiProviderId) {
    try {
      await clearAiProviderSecret(providerId);
      byId<HTMLInputElement>(`ai-provider-${providerId}-secret`).value = "";
      await credentialStatus.refresh(providerId);
      deps.showToast("Stored AI key cleared.", "info");
    } catch (error) {
      deps.log(`Failed to clear AI credential: ${toErrorMessage(error)}`, "ERROR");
      deps.showToast(`Failed to clear AI key: ${toErrorMessage(error)}`, "error");
    }
  }

  async function focusSettings(section: AiSettingsSection = "routing") {
    const copy = {
      openai: ["AI Provider: OpenAI Compatible", "Configure the remote OpenAI-compatible endpoint, credential, and connection status."],
      gemini: ["AI Provider: Google Gemini", "Configure the Google Gemini endpoint, credential, and connection status."],
      "local-ai": ["AI Provider: Local AI", "Configure local inference, runtimes, models, and capability packs."],
      routing: ["AI Task Routing", "Choose the provider and preferred model used by each AI task family."],
    } satisfies Record<AiSettingsSection, [string, string]>;
    byId<HTMLElement>("ai-settings-title").textContent = copy[section][0];
    byId<HTMLElement>("ai-settings-description").textContent = copy[section][1];
    for (const panel of document.querySelectorAll<HTMLElement>("[data-ai-settings-section]")) {
      panel.hidden = panel.dataset.aiSettingsSection !== section;
    }
    openModal({ backdrop: byId<HTMLElement>("ai-settings-modal") });
  }

  async function focusJobs() {
    requestAnimationFrame(() => byId<HTMLElement>("ai-jobs-panel").scrollIntoView({ block: "nearest" }));
  }

  async function refreshLocalModels() {
    try {
      localModels = await listLocalImageModels();
      await triggerDiscovery("local-ai");
    } catch (error) {
      deps.log(`Failed to list local image models: ${toErrorMessage(error)}`, "ERROR");
      deps.showToast(`Failed to list local image models: ${toErrorMessage(error)}`, "error");
    }
  }

  async function refreshLocalRuntime() {
    try {
      const backend = deps.getSettings().ai.providers["local-ai"].backend ?? "auto";
      localRuntimeStatus = await getLocalImageRuntimeStatus(backend);
    } catch (error) {
      localRuntimeStatus = null;
      deps.log(`Failed to inspect local image runtime: ${toErrorMessage(error)}`, "WARN");
    }
    renderLocalRuntimeStatus();
    renderLocalCapabilitySummary();
    renderProviderStatuses();
  }

  async function refreshLocalCapabilities() {
    const host = document.getElementById("ai-local-capability-packs-list");
    if (!host) return;
    localCapabilityStatusMessage = "Checking local AI capabilities...";
    renderLocalCapabilityPacks();
    try {
      const backend = deps.getSettings().ai.providers["local-ai"].backend ?? "auto";
      [localCapabilityCatalog, localCapabilities] = await Promise.all([
        listLocalCapabilityPackCatalog(backend),
        getLocalAiCapabilities(),
      ]);
      localCapabilityStatusMessage = "Capability pack catalog is up to date.";
    } catch (error) {
      localCapabilityStatusMessage = `Capability status unavailable: ${toErrorMessage(error)}`;
      deps.log(`Failed to load local AI capability packs: ${toErrorMessage(error)}`, "WARN");
    }
    renderLocalCapabilityPacks();
    renderProviderStatuses();
    applyIcons();
  }

  function renderLocalCapabilityPacks() {
    const list = document.getElementById("ai-local-capability-packs-list");
    if (!list) return;
    const status = document.getElementById("ai-local-capability-packs-status");
    if (status) status.textContent = localCapabilityStatusMessage;
    list.innerHTML = "";

    for (const pack of localCapabilityCatalog) {
      const row = document.createElement("article");
      row.className = "ai-capability-pack-row";
      row.dataset.localCapabilityPackId = pack.id;

      const heading = document.createElement("div");
      heading.className = "pane-heading-row";
      const title = document.createElement("strong");
      title.textContent = capabilityPackTitle(pack);
      const ready = pack.families.every((family) => localCapabilities?.find((status) => status.family === family)?.ready);
      const badge = document.createElement("span");
      badge.className = `badge ${ready ? "success" : "beta"}`;
      badge.textContent = ready ? "ready" : "not installed";
      heading.append(title, badge);

      const model = document.createElement("div");
      model.className = "ai-capability-pack-model";
      model.textContent = pack.model;

      const familyBadges = buildTaskFamilyBadges(pack.families);

      const plan = safeCapabilityInstallPlan(pack.id);
      const totalSize = plan.reduce((total, plannedPack) => total + capabilityPackDownloadSize(plannedPack), 0);
      const details = document.createElement("div");
      details.className = "hint";
      details.textContent = `${formatCapabilityDownloadSize(totalSize || capabilityPackDownloadSize(pack))}${plan.length > 1 ? " including dependencies" : " download"}`;

      if (pack.dependencies.length) {
        const dependencies = document.createElement("div");
        dependencies.className = "hint";
        dependencies.textContent = `Installs first: ${pack.dependencies.map((id) => capabilityPackTitle(localCapabilityCatalog.find((candidate) => candidate.id === id))).join(", ")}.`;
        row.append(heading, model, familyBadges, details, dependencies);
      } else {
        row.append(heading, model, familyBadges, details);
      }

      const installProgress = localCapabilityInstallProgress.get(pack.id);
      if (installProgress && installProgress.status === "downloading") {
        row.appendChild(buildDownloadProgress(
          installProgress.downloaded,
          installProgress.total,
          installProgress.artifactFileName ? `Downloading ${installProgress.artifactFileName}` : "Downloading model pack",
        ));
      }

      const provenance = document.createElement("p");
      provenance.className = "hint ai-capability-pack-provenance";
      provenance.textContent = pack.provenance;
      row.appendChild(provenance);

      const licenses = document.createElement("div");
      licenses.className = "ai-capability-pack-licenses";
      licenses.append("Licenses: ");
      for (const [index, license] of pack.licenses.entries()) {
        if (index) licenses.append(" · ");
        const link = document.createElement("a");
        link.href = license.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = `${license.name} (${license.spdxId})`;
        licenses.appendChild(link);
      }
      row.appendChild(licenses);

      const planNeedsAcceptance = plan.some((plannedPack) => plannedPack.licenses.some((license) => license.requiresAcceptance));
      if (planNeedsAcceptance && !ready) {
        const acceptance = document.createElement("label");
        acceptance.className = "checkbox-label";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.localCapabilityLicenseAccepted = pack.id;
        const copy = document.createElement("span");
        copy.textContent = "I accept the required licenses for this pack and its dependencies.";
        acceptance.append(checkbox, copy);
        row.appendChild(acceptance);
      }

      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary-btn slim-btn";
      button.dataset.localCapabilityInstall = pack.id;
      button.disabled = ready || localCapabilityInstallingPackId !== null;
      if (localCapabilityInstallingPackId === pack.id) button.classList.add("is-loading");
      button.innerHTML = `<i data-lucide="${ready ? "check" : "download"}"></i><span>${ready ? "Installed" : "Install"}</span>`;
      row.appendChild(button);
      list.appendChild(row);
    }
    renderLocalCapabilitySummary();
  }

  function renderLocalCapabilitySummary() {
    const summary = document.getElementById("ai-local-capabilities-summary");
    if (!summary) return;
    summary.innerHTML = "";
    for (const family of AI_TASK_FAMILIES) {
      const item = document.createElement("span");
      const readiness = localFamilyReadiness(family);
      item.className = `ai-capability-family-status ${readiness === "ready" ? "is-ready" : readiness === "checking" ? "is-checking" : "is-missing"}`;
      item.textContent = `${titleCaseFamily(family)}: ${readiness === "ready" ? "Ready" : readiness === "checking" ? "Checking" : "Setup required"}`;
      summary.appendChild(item);
    }
  }

  async function installLocalCapabilityPack(packId: string, licenseAccepted: boolean) {
    if (localCapabilityInstallingPackId || !localCapabilities) return;
    const installPlan = safeCapabilityInstallPlan(packId);
    localCapabilityInstallingPackId = packId;
    for (const pack of installPlan) {
      localCapabilityInstallProgress.delete(pack.id);
    }
    localCapabilityStatusMessage = `Installing ${capabilityPackTitle(localCapabilityCatalog.find((pack) => pack.id === packId))}...`;
    renderLocalCapabilityPacks();
    try {
      const backend = deps.getSettings().ai.providers["local-ai"].backend ?? "auto";
      localCapabilities = await installLocalCapabilityPackWithDependencies({
        packId,
        backend,
        licenseAccepted,
        catalog: localCapabilityCatalog,
        capabilities: localCapabilities,
        onInstalling: (pack, index, total) => {
          localCapabilityStatusMessage = `Installing ${capabilityPackTitle(pack)} (${index + 1}/${total})...`;
          renderLocalCapabilityPacks();
        },
      });
      localCapabilityStatusMessage = "Capability pack installation complete.";
      deps.showToast("Local AI capability pack installed.", "success");
      discovery.clearCache("local-ai");
    } catch (error) {
      localCapabilityStatusMessage = `Capability pack installation failed: ${toErrorMessage(error)}`;
      deps.log(localCapabilityStatusMessage, "ERROR");
      deps.showToast(localCapabilityStatusMessage, "error");
    } finally {
      localCapabilityInstallingPackId = null;
      for (const pack of installPlan) {
        localCapabilityInstallProgress.delete(pack.id);
      }
      renderLocalCapabilityPacks();
      renderProviderStatuses();
      applyIcons();
    }
  }

  function safeCapabilityInstallPlan(packId: string): LocalCapabilityPackManifest[] {
    try {
      return buildCapabilityPackInstallPlan(packId, localCapabilityCatalog, localCapabilities ?? []);
    } catch {
      return localCapabilityCatalog.filter((pack) => pack.id === packId);
    }
  }

  function localFamilyReadiness(family: AiTaskFamily): "ready" | "missing" | "checking" {
    if (family === "generation" || family === "inpainting" || family === "enhancement") {
      const hasModel = !!deps.getSettings().ai.providers["local-ai"].modelPath?.trim();
      if (!hasModel) return "missing";
      return localRuntimeStatus === null ? "checking" : localRuntimeStatus.installed ? "ready" : "missing";
    }
    if (localCapabilities === null) return "checking";
    return localCapabilities.find((status) => status.family === family)?.ready ? "ready" : "missing";
  }

  function localProviderReadinessText(): string {
    return AI_TASK_FAMILIES
      .map((family) => `${titleCaseFamily(family)}: ${localFamilyReadiness(family) === "ready" ? "ready" : localFamilyReadiness(family) === "checking" ? "checking" : "setup required"}`)
      .join(" · ");
  }

  function capabilityPackTitle(pack: LocalCapabilityPackManifest | undefined): string {
    if (!pack) return "Unknown capability pack";
    return pack.families.includes("segmentation") ? "SAM segmentation" : "Qwen VLM";
  }

  function renderLocalRuntimeStatus() {
    const status = document.getElementById("ai-local-runtime-status");
    const button = document.getElementById("ai-local-runtime-install-btn") as HTMLButtonElement | null;
    if (!status || !button) return;
    button.disabled = localRuntimeInstalling;
    const label = button.querySelector("span");
    if (localRuntimeInstalling) {
      status.textContent = "Downloading and verifying the local inference runtime...";
      if (label) label.textContent = "Installing...";
      return;
    }
    if (!localRuntimeStatus) {
      status.textContent = "Runtime status is unavailable.";
      if (label) label.textContent = "Install runtime";
      return;
    }
    if (localRuntimeStatus.installed) {
      status.textContent = `${titleCaseFamily(localRuntimeStatus.backend)} runtime ${localRuntimeStatus.version} is installed.`;
      if (label) label.textContent = "Reinstall runtime";
      return;
    }
    status.textContent = `${titleCaseFamily(localRuntimeStatus.backend)} runtime required (${formatBytes(localRuntimeStatus.downloadSizeBytes)} download).`;
    if (label) label.textContent = "Install runtime";
  }

  async function installSelectedLocalRuntime() {
    const backend = deps.getSettings().ai.providers["local-ai"].backend ?? "auto";
    localRuntimeInstalling = true;
    renderLocalRuntimeStatus();
    try {
      localRuntimeStatus = await installLocalImageRuntime(backend);
      deps.showToast(`${titleCaseFamily(localRuntimeStatus.backend)} local inference runtime installed.`, "success");
    } catch (error) {
      deps.showToast(`Runtime install failed: ${toErrorMessage(error)}`, "error");
    } finally {
      localRuntimeInstalling = false;
      renderLocalRuntimeStatus();
    }
  }

  function renderLocalModelsList() {
    const list = byId<HTMLElement>("ai-local-models-list");
    list.innerHTML = "";
    if (localModels.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ai-jobs-empty";
      empty.textContent = "Refresh to show default and downloaded local image models.";
      list.appendChild(empty);
      return;
    }
    for (const model of localModels) {
      const row = document.createElement("div");
      row.className = "history-row ai-local-model-row";
      row.dataset.localModelId = model.id;
      const title = document.createElement("strong");
      title.textContent = model.label;
      const meta = document.createElement("div");
      meta.className = "ai-job-note";
      meta.textContent = [kindLabel(model.kind), model.installed && model.path ? model.path : model.repo ? `hf.co/${model.repo}` : null]
        .filter(Boolean)
        .join(" - ");
      const familyBadges = buildTaskFamilyBadges(localImageModelFamilies(model.kind));
      const actions = document.createElement("div");
      actions.className = "ai-job-actions";
      if (model.installed && model.path) {
        actions.appendChild(localModelAction(model, "use", useLabel(model.kind), "check"));
      } else if (localModelDownloadIds.has(model.id)) {
        actions.appendChild(localModelAction(model, "cancel", "Cancel", "x"));
      } else if (model.repo) {
        actions.appendChild(localModelAction(model, "download", "Download", "download"));
      }
      row.append(title, familyBadges, meta);
      if (localModelDownloadIds.has(model.id)) {
        const progress = localModelDownloadProgress.get(model.id);
        row.appendChild(buildDownloadProgress(
          progress?.downloaded ?? 0,
          progress?.total ?? model.approxSizeBytes,
          "Downloading model",
          "ai-local-model-progress",
        ));
      }
      row.appendChild(actions);
      list.appendChild(row);
    }
  }

  function renderLocalModelSelectionSummary() {
    const host = document.getElementById("ai-local-model-selection-summary");
    if (!host) return;
    const local = deps.getSettings().ai.providers["local-ai"];
    const selected = [
      local.modelPath ? `Model: ${local.modelPath}` : null,
      local.vaePath ? `VAE: ${local.vaePath}` : null,
      local.textEncoderPath ? `Text encoder: ${local.textEncoderPath}` : null,
      local.clipLPath ? `CLIP-L: ${local.clipLPath}` : null,
      local.t5xxlPath ? `T5 XXL: ${local.t5xxlPath}` : null,
      local.imageEncoderPath ? `Image encoder: ${local.imageEncoderPath}` : null,
      local.imageAdapterPath ? `Image adapter: ${local.imageAdapterPath}` : null,
    ].filter(Boolean);
    host.textContent = selected.length ? selected.join(" | ") : "No local model selected yet.";
  }

  function localModelAction(model: LocalImageModelInfo, action: string, label: string, icon: string) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary-btn slim-btn";
    button.dataset.localModelAction = action;
    button.dataset.localModelId = model.id;
    button.innerHTML = `<i data-lucide="${icon}"></i><span>${label}</span>`;
    return button;
  }

  function kindLabel(kind: LocalImageModelKind): string {
    switch (kind) {
      case "diffusion-model": return "Main model";
      case "vae": return "VAE";
      case "text-encoder": return "Text encoder";
      case "clip-l": return "CLIP-L";
      case "t5xxl": return "T5 XXL";
      case "image-encoder": return "Image encoder";
      case "image-adapter": return "Image adapter";
    }
  }

  function useLabel(kind: LocalImageModelKind): string {
    return kind === "diffusion-model" ? "Use model" : `Use ${kindLabel(kind)}`;
  }

  async function useLocalModel(model: LocalImageModelInfo) {
    if (!model.path) return;
    const key = localModelSettingsKey(model.kind);
    await updateAiSettings((current) => ({
      ...current,
      providers: {
        ...current.providers,
        "local-ai": {
          ...current.providers["local-ai"],
          [key]: model.path,
        },
      },
    }), `Selected ${model.label}.`);
  }

  function localModelSettingsKey(kind: LocalImageModelKind): "modelPath" | "vaePath" | "textEncoderPath" | "clipLPath" | "t5xxlPath" | "imageEncoderPath" | "imageAdapterPath" {
    if (kind === "diffusion-model") return "modelPath";
    if (kind === "vae") return "vaePath";
    if (kind === "clip-l") return "clipLPath";
    if (kind === "t5xxl") return "t5xxlPath";
    if (kind === "image-encoder") return "imageEncoderPath";
    if (kind === "image-adapter") return "imageAdapterPath";
    return "textEncoderPath";
  }

  async function startLocalModelDownload(model: LocalImageModelInfo) {
    if (!localModels.some((candidate) => candidate.id === model.id)) {
      localModels.push(model);
    }
    localModelDownloadIds.add(model.id);
    localModelDownloadProgress.delete(model.id);
    render();
    try {
      await downloadLocalImageModel({ id: model.id, repo: model.repo, file: model.file, kind: model.kind });
      deps.showToast("Local image model downloaded.", "success");
    } catch (error) {
      const message = toErrorMessage(error);
      if (message !== "cancelled") {
        deps.showToast(`Download failed: ${message}`, "error");
      }
    } finally {
      localModelDownloadIds.delete(model.id);
      localModelDownloadProgress.delete(model.id);
      await refreshLocalModels();
    }
  }

  function queueValidation(providerId: AiProviderId) {
    const job = queue.enqueueValidation(providerId, `Validate ${runtime.listProviders().find((provider) => provider.id === providerId)?.displayName ?? providerId}`);
    render();
    return job;
  }

  function queueTask<TTask extends AiTask>(request: AiRuntimeTaskRequest<TTask>, title: string) {
    const route = deps.getSettings().ai.routing[request.task.family];
    const job = queue.enqueueTask({
      ...request,
      plannedProviderId: request.plannedProviderId ?? route.primaryProviderId,
      plannedModel: request.plannedModel ?? (route.preferredModel.trim() || undefined),
    }, title);
    render();
    return job;
  }

  function bindProviderCard(providerId: AiProviderId) {
    const domProviderId = providerDomId(providerId);
    if (!document.getElementById(`ai-provider-${domProviderId}-enabled`)) {
      return;
    }
    byId<HTMLInputElement>(`ai-provider-${domProviderId}-enabled`).addEventListener("change", async (event) => {
      const enabled = (event.currentTarget as HTMLInputElement).checked;
      await updateAiSettings((current) => ({
        ...current,
        providers: {
          ...current.providers,
          [providerId]: {
            ...current.providers[providerId],
            enabled,
          },
        },
      }));
      if (enabled) {
        void triggerDiscovery(providerId);
      } else {
        discovery.clearCache(providerId);
      }
    });

    byId<HTMLInputElement>(`ai-provider-${domProviderId}-endpoint`).addEventListener("change", async (event) => {
      await updateAiSettings((current) => ({
        ...current,
        providers: {
          ...current.providers,
          [providerId]: {
            ...current.providers[providerId],
            endpoint: (event.currentTarget as HTMLInputElement).value.trim(),
          },
        },
      }));
    });

    if (providerId === "local-ai") {
      bindLocalPathField("ai-provider-local-stable-diffusion-cpp-executable-path", "executablePath");
      byId<HTMLSelectElement>("ai-provider-local-stable-diffusion-cpp-backend").addEventListener("change", async (event) => {
        const backend = (event.currentTarget as HTMLSelectElement).value as LocalImageBackend;
        await updateAiSettings((current) => ({
          ...current,
          providers: {
            ...current.providers,
            "local-ai": {
              ...current.providers["local-ai"],
              backend,
            },
          },
        }));
        discovery.clearCache("local-ai");
        void refreshLocalRuntime();
        void refreshLocalCapabilities();
      });
      bindLocalPathField("ai-provider-local-stable-diffusion-cpp-extra-args", "extraArgs");
    }

    byId<HTMLButtonElement>(`ai-provider-${domProviderId}-save-secret-btn`).addEventListener("click", () => {
      void saveProviderSecret(providerId);
    });
    byId<HTMLButtonElement>(`ai-provider-${domProviderId}-clear-secret-btn`).addEventListener("click", () => {
      void clearProviderSecret(providerId);
    });
    byId<HTMLButtonElement>(`ai-provider-${domProviderId}-validate-btn`).addEventListener("click", () => {
      queueValidation(providerId);
      deps.showToast("Provider validation queued.", "info");
    });
  }

  function bindLocalPathField(id: string, key: "executablePath" | "modelPath" | "vaePath" | "textEncoderPath" | "clipLPath" | "t5xxlPath" | "imageEncoderPath" | "imageAdapterPath" | "extraArgs") {
    byId<HTMLInputElement>(id).addEventListener("change", async (event) => {
      await updateAiSettings((current) => ({
        ...current,
        providers: {
          ...current.providers,
          "local-ai": {
            ...current.providers["local-ai"],
            [key]: (event.currentTarget as HTMLInputElement).value.trim(),
          },
        },
      }));
      discovery.clearCache("local-ai");
    });
  }

  function bind() {
    void credentialStatus.refreshAll();

    const settings = deps.getSettings().ai;
    for (const providerId of AI_PROVIDER_IDS) {
      if (settings.providers[providerId].enabled) {
        void triggerDiscovery(providerId);
      }
    }

    byId<HTMLInputElement>("ai-show-estimated-costs-checkbox").addEventListener("change", async (event) => {
      await updateAiSettings((current) => ({
        ...current,
        showEstimatedCosts: (event.currentTarget as HTMLInputElement).checked,
      }));
    });

    for (const providerId of AI_PROVIDER_IDS) {
      bindProviderCard(providerId);
    }

    byId<HTMLButtonElement>("focus-ai-jobs-btn").addEventListener("click", () => {
      void focusJobs();
    });
    byId<HTMLButtonElement>("focus-ai-settings-btn").addEventListener("click", () => {
      void focusSettings();
    });
    byId<HTMLButtonElement>("ai-jobs-status-btn").addEventListener("click", () => {
      void focusJobs();
    });
    byId<HTMLElement>("ai-routing-grid").addEventListener("change", (event) => {
      const target = event.target;
      if (target instanceof HTMLElement) {
        void handleRouteFieldChange(target);
      }
    });
    byId<HTMLElement>("ai-jobs-list").addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }
      const button = target.closest<HTMLButtonElement>("[data-ai-job-action]");
      if (!button) {
        return;
      }
      const jobId = button.dataset.aiJobId ?? "";
      const action = button.dataset.aiJobAction;
      if (action === "cancel") {
        queue.cancelJob(jobId);
      }
      if (action === "retry") {
        queue.retryJob(jobId);
      }
      if (action === "inspect") {
        const job = queue.listJobs().find((candidate) => candidate.id === jobId);
        if (job?.inspection) {
          const artifacts = job.taskResult?.response.ok ? job.taskResult.response.artifacts : [];
          openAiJobInspectionModal(job.title, job.inspection, artifacts);
        }
      }
    });
    document.getElementById("ai-local-models-refresh-btn")?.addEventListener("click", () => void refreshLocalModels());
    document.getElementById("ai-local-runtime-install-btn")?.addEventListener("click", () => void installSelectedLocalRuntime());
    document.getElementById("ai-local-capability-packs-list")?.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-local-capability-install]");
      if (!button?.dataset.localCapabilityInstall) return;
      const packId = button.dataset.localCapabilityInstall;
      const plan = safeCapabilityInstallPlan(packId);
      const requiresAcceptance = plan.some((pack) => pack.licenses.some((license) => license.requiresAcceptance));
      const acceptance = Array.from(document.querySelectorAll<HTMLInputElement>("[data-local-capability-license-accepted]"))
        .find((checkbox) => checkbox.dataset.localCapabilityLicenseAccepted === packId);
      const licenseAccepted = !!acceptance?.checked;
      if (requiresAcceptance && !licenseAccepted) {
        deps.showToast("Accept the required capability pack licenses before installing.", "error");
        return;
      }
      void installLocalCapabilityPack(packId, licenseAccepted);
    });
    document.getElementById("ai-local-model-custom-download-btn")?.addEventListener("click", () => {
      const repo = byId<HTMLInputElement>("ai-local-model-custom-repo").value.trim();
      const file = byId<HTMLInputElement>("ai-local-model-custom-file").value.trim();
      const kind = byId<HTMLSelectElement>("ai-local-model-custom-kind").value as LocalImageModelKind;
      if (!repo || !file) {
        byId<HTMLElement>("ai-local-model-custom-hint").textContent = "Enter both a Hugging Face repo and file path.";
        return;
      }
      const id = `custom-${kind}-${file.split("/").pop()?.replace(/\.[^.]+$/, "") ?? "model"}`;
      void startLocalModelDownload({ id, kind, label: `${file} (custom)`, repo, file, approxSizeBytes: null, installed: false, path: null, source: "custom" });
    });
    document.getElementById("ai-local-models-list")?.addEventListener("click", (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-local-model-action]");
      if (!button) return;
      const model = localModels.find((candidate) => candidate.id === button.dataset.localModelId);
      if (!model) return;
      if (button.dataset.localModelAction === "use") void useLocalModel(model);
      if (button.dataset.localModelAction === "download") void startLocalModelDownload(model);
      if (button.dataset.localModelAction === "cancel") void cancelLocalImageModelDownload(model.id);
    });
    void listen<LocalImageDownloadProgress>("local-image-model-download-progress", (event) => {
      const progress = event.payload;
      localModelDownloadProgress.set(progress.id, progress);
      renderLocalModelsList();
      applyIcons();
    }).catch((error) => deps.log(`Failed to listen for local model downloads: ${toErrorMessage(error)}`, "WARN"));
    void listen<LocalCapabilityInstallProgress>("local-ai-capability-pack-install-progress", (event) => {
      localCapabilityInstallProgress.set(event.payload.packId, event.payload);
      renderLocalCapabilityPacks();
      applyIcons();
    }).catch((error) => deps.log(`Failed to listen for local capability installation: ${toErrorMessage(error)}`, "WARN"));
    if (document.getElementById("ai-local-models-list")) {
      void refreshLocalModels();
      void refreshLocalRuntime();
    }
    if (document.getElementById("ai-local-capability-packs-list")) {
      void refreshLocalCapabilities();
    }
  }

  function render() {
    renderSettingsSurface();
    renderJobsSurface();
    applyIcons();
  }

  return {
    bind,
    render,
    focusSettings,
    focusJobs,
    subscribeJobs: (listener) => queue.subscribe(listener),
    getJob: (jobId) => queue.listJobs().find((job) => job.id === jobId) ?? null,
    queueTask,
    queueValidation,
    discoverModels: (providerId) => triggerDiscovery(providerId),
  };
}

function titleCaseFamily(value: string): string {
  return value
    .split(/[-\s]/g)
    .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : part))
    .join(" ");
}

function localImageModelFamilies(_kind: LocalImageModelKind): AiTaskFamily[] {
  return ["generation", "inpainting", "enhancement"];
}

function buildTaskFamilyBadges(families: readonly AiTaskFamily[]): HTMLElement {
  const badges = document.createElement("div");
  badges.className = "ai-model-task-badges";
  badges.setAttribute("aria-label", "Supported task types");
  for (const family of families) {
    const badge = document.createElement("span");
    badge.className = "badge default";
    badge.textContent = titleCaseFamily(family);
    badges.appendChild(badge);
  }
  return badges;
}

function buildDownloadProgress(
  downloaded: number,
  total: number | null | undefined,
  label: string,
  className = "",
): HTMLElement {
  const wrapper = document.createElement("div");
  wrapper.className = `ai-download-progress ${className}`.trim();
  const percentage = total && total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
  const copy = document.createElement("div");
  copy.className = "ai-download-progress-copy";
  copy.textContent = percentage === null
    ? `${label} · ${formatBytes(downloaded)}`
    : `${label} · ${percentage}% · ${formatBytes(downloaded)} / ${formatBytes(total)}`;
  const progress = document.createElement("div");
  progress.className = `progress-bar${percentage === null ? " indeterminate" : ""}`;
  progress.setAttribute("role", "progressbar");
  progress.setAttribute("aria-label", label);
  if (percentage !== null) {
    progress.style.setProperty("--progress", `${percentage}%`);
    progress.setAttribute("aria-valuenow", String(percentage));
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", "100");
  }
  const fill = document.createElement("div");
  fill.className = "progress-fill";
  progress.appendChild(fill);
  wrapper.append(copy, progress);
  return wrapper;
}

function providerDomId(providerId: AiProviderId): string {
  // Keep compatibility with the existing settings markup while the persisted/product id evolves independently.
  return providerId === "local-ai" ? "local-stable-diffusion-cpp" : providerId;
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "?";
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${Math.round(bytes / 1_000_000)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

function formatCapabilityDownloadSize(bytes: number): string {
  if (bytes >= 1_000_000_000) return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${(bytes / 1_000).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${bytes} B`;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
