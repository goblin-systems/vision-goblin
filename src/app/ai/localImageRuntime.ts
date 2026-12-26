import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { LocalImageBackend } from "./config";

export interface LocalImageRuntimeStatus {
  installed: boolean;
  backend: Exclude<LocalImageBackend, "auto">;
  version: string;
  downloadSizeBytes: number;
  runnerPath: string | null;
}

export type LocalImageRuntimeInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export async function getLocalImageRuntimeStatus(
  backend: LocalImageBackend,
  invoke: LocalImageRuntimeInvoke = tauriInvoke,
): Promise<LocalImageRuntimeStatus> {
  return invoke("local_image_runtime_status", { backend }) as Promise<LocalImageRuntimeStatus>;
}

export async function installLocalImageRuntime(
  backend: LocalImageBackend,
  invoke: LocalImageRuntimeInvoke = tauriInvoke,
): Promise<LocalImageRuntimeStatus> {
  return invoke("local_image_runtime_install", { backend }) as Promise<LocalImageRuntimeStatus>;
}
