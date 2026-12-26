import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { LocalImageBackend } from "./config";
import type { AiTaskFamily } from "./types";

export type LocalCapabilityFamily = Extract<AiTaskFamily, "segmentation" | "captioning" | "text-replacement">;
export type LocalCapabilityArtifactKind = "model" | "mmproj" | "runtime";
export type LocalCapabilityInstallMethod = "raw" | "zip";

export interface LocalCapabilityPackArtifact {
  kind: LocalCapabilityArtifactKind;
  installMethod: LocalCapabilityInstallMethod;
  fileName: string;
  url: string;
  sha256: string;
  sizeBytes: number;
  licenseId: string;
}

export interface LocalCapabilityPackLicense {
  id: string;
  name: string;
  spdxId: string;
  url: string;
  requiresAcceptance: boolean;
}

export interface LocalCapabilityPackManifest {
  schemaVersion: number;
  id: string;
  version: string;
  families: LocalCapabilityFamily[];
  model: string;
  dependencies: string[];
  provenance: string;
  artifacts: LocalCapabilityPackArtifact[];
  licenses: LocalCapabilityPackLicense[];
}

export interface LocalAiCapabilityStatus {
  family: LocalCapabilityFamily;
  ready: boolean;
  installedPackId: string | null;
  model: string | null;
  installablePackIds: string[];
}

export type LocalCapabilityPacksInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export interface InstallLocalCapabilityPackOptions {
  packId: string;
  backend: LocalImageBackend;
  licenseAccepted: boolean;
  catalog: readonly LocalCapabilityPackManifest[];
  capabilities: readonly LocalAiCapabilityStatus[];
  onInstalling?: (pack: LocalCapabilityPackManifest, index: number, total: number) => void;
}

export async function listLocalCapabilityPackCatalog(
  backend: LocalImageBackend,
  invoke: LocalCapabilityPacksInvoke = tauriInvoke,
): Promise<LocalCapabilityPackManifest[]> {
  return invoke("local_ai_capability_pack_catalog", { backend }) as Promise<LocalCapabilityPackManifest[]>;
}

export async function getLocalAiCapabilities(
  invoke: LocalCapabilityPacksInvoke = tauriInvoke,
): Promise<LocalAiCapabilityStatus[]> {
  return invoke("local_ai_capabilities") as Promise<LocalAiCapabilityStatus[]>;
}

export function capabilityPackDownloadSize(pack: LocalCapabilityPackManifest): number {
  return pack.artifacts.reduce((total, artifact) => total + artifact.sizeBytes, 0);
}

export function buildCapabilityPackInstallPlan(
  packId: string,
  catalog: readonly LocalCapabilityPackManifest[],
  capabilities: readonly LocalAiCapabilityStatus[],
): LocalCapabilityPackManifest[] {
  const byId = new Map(catalog.map((pack) => [pack.id, pack]));
  const installed = new Set(capabilities.flatMap((status) => status.installedPackId ? [status.installedPackId] : []));
  const visiting = new Set<string>();
  const planned = new Set<string>();
  const plan: LocalCapabilityPackManifest[] = [];

  function visit(id: string, parentId?: string): void {
    if (installed.has(id) || planned.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Capability pack dependency cycle includes '${id}'.`);
    }
    const pack = byId.get(id);
    if (!pack) {
      throw new Error(parentId
        ? `Capability pack '${parentId}' dependency '${id}' is unavailable in this catalog.`
        : `Capability pack '${id}' is unavailable in this catalog.`);
    }
    visiting.add(id);
    for (const dependencyId of pack.dependencies) {
      visit(dependencyId, pack.id);
    }
    visiting.delete(id);
    planned.add(id);
    plan.push(pack);
  }

  visit(packId);
  return plan;
}

export async function installLocalCapabilityPackWithDependencies(
  options: InstallLocalCapabilityPackOptions,
  invoke: LocalCapabilityPacksInvoke = tauriInvoke,
): Promise<LocalAiCapabilityStatus[]> {
  const plan = buildCapabilityPackInstallPlan(options.packId, options.catalog, options.capabilities);
  if (!options.licenseAccepted && plan.some((pack) => pack.licenses.some((license) => license.requiresAcceptance))) {
    throw new Error("Accept the required capability pack licenses before installing.");
  }

  let capabilities = [...options.capabilities];
  for (const [index, pack] of plan.entries()) {
    options.onInstalling?.(pack, index, plan.length);
    capabilities = await invoke("local_ai_capability_pack_install", {
      packId: pack.id,
      backend: options.backend,
      licenseAccepted: options.licenseAccepted,
    }) as LocalAiCapabilityStatus[];
  }
  return capabilities;
}
