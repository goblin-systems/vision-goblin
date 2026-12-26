use super::dto::{
    CapabilityStatus, InstallablePackIds, LocalAiError, LocalAiExecuteRequest,
    LocalAiExecuteResponse, LocalAiFamily,
};
use super::engine::{EngineRegistry, QwenVlEngine};
use super::installer::read_verified_manifest;
use super::llama_server::LlamaServerManager;
use super::manifest::CapabilityPackManifest;
use super::sam::SamSegmentationEngine;
use std::path::{Path, PathBuf};
use std::sync::Arc;

const SEGMENTATION_PACKS: &[&str] = &[super::catalog::SEGMENTATION_PACK_ID];
const CAPTIONING_PACKS: &[&str] = &[QWEN_PACK_ID];
const TEXT_REPLACEMENT_PACKS: &[&str] = &[QWEN_PACK_ID];

pub struct LocalAiCoordinator {
    packs_dir: PathBuf,
    engines: EngineRegistry,
}

impl LocalAiCoordinator {
    pub fn new(packs_dir: PathBuf) -> Self {
        let server = Arc::new(LlamaServerManager::new());
        let qwen = Arc::new(QwenVlEngine::new(server));
        let mut engines = EngineRegistry::default();
        engines.register(
            LocalAiFamily::Segmentation,
            Arc::new(SamSegmentationEngine::new(packs_dir.clone(), qwen.clone())),
        );
        engines.register(LocalAiFamily::Captioning, qwen.clone());
        engines.register(LocalAiFamily::TextReplacement, qwen);
        Self { packs_dir, engines }
    }

    pub fn execute(
        &self,
        request: LocalAiExecuteRequest,
    ) -> Result<LocalAiExecuteResponse, LocalAiError> {
        let installed = self
            .installed_for(request.family, request.preferred_model.as_deref())
            .ok_or_else(|| LocalAiError::MissingCapabilityPack {
                family: request.family,
                required_pack_ids: pack_ids(request.family),
                message: format!(
                    "No installed local AI capability pack supports {}. Install one of the reported capability pack IDs before retrying.",
                    request.family.as_str()
                ),
            })?;
        let engine = self.engines.get(request.family).ok_or_else(|| {
            LocalAiError::EngineUnavailable {
                family: request.family,
                model: installed.manifest.model.clone(),
                message: format!(
                    "The '{}' capability pack is installed, but its native {} engine is not available in this build.",
                    installed.manifest.id,
                    request.family.as_str()
                ),
            }
        })?;
        engine.execute(&request, &installed.manifest, &installed.path)
    }

    pub fn capabilities(&self) -> Vec<CapabilityStatus> {
        LocalAiFamily::ALL
            .into_iter()
            .map(|family| {
                let installed = self.installed_for(family, None);
                CapabilityStatus {
                    family,
                    ready: installed.as_ref().is_some_and(|pack| {
                        self.engines.get(family).is_some()
                            && pack
                                .manifest
                                .dependencies
                                .iter()
                                .all(|dependency| self.installed_by_id(dependency).is_some())
                    }),
                    installed_pack_id: installed.as_ref().map(|pack| pack.manifest.id.clone()),
                    model: installed.map(|pack| pack.manifest.model),
                    installable_pack_ids: pack_ids(family),
                }
            })
            .collect()
    }

    fn installed_for(
        &self,
        family: LocalAiFamily,
        preferred: Option<&str>,
    ) -> Option<InstalledPack> {
        let entries = std::fs::read_dir(&self.packs_dir).ok()?;
        let mut candidates = Vec::new();
        for entry in entries.flatten() {
            collect_manifests(&entry.path(), family, &mut candidates);
        }
        candidates.sort_by(|left, right| left.manifest.id.cmp(&right.manifest.id));
        preferred
            .and_then(|preferred| {
                candidates
                    .iter()
                    .position(|pack| {
                        pack.manifest.id == preferred || pack.manifest.model == preferred
                    })
                    .map(|index| candidates.remove(index))
            })
            .or_else(|| candidates.into_iter().next())
    }

    fn installed_by_id(&self, pack_id: &str) -> Option<InstalledPack> {
        let mut candidates = Vec::new();
        collect_pack_manifests(&self.packs_dir.join(pack_id), &mut candidates);
        candidates.sort_by(|left, right| left.manifest.version.cmp(&right.manifest.version));
        candidates.into_iter().next()
    }
}

struct InstalledPack {
    path: PathBuf,
    manifest: CapabilityPackManifest,
}

fn collect_manifests(path: &Path, family: LocalAiFamily, output: &mut Vec<InstalledPack>) {
    let mut packs = Vec::new();
    collect_pack_manifests(path, &mut packs);
    output.extend(
        packs
            .into_iter()
            .filter(|pack| pack.manifest.families.contains(&family)),
    );
}

fn collect_pack_manifests(path: &Path, output: &mut Vec<InstalledPack>) {
    let Ok(versions) = std::fs::read_dir(path) else {
        return;
    };
    for version in versions.flatten() {
        let pack_dir = version.path();
        let Ok(manifest) = read_verified_manifest(&pack_dir) else {
            continue;
        };
        output.push(InstalledPack {
            path: pack_dir,
            manifest,
        });
    }
}

pub fn installable_pack_ids() -> Vec<InstallablePackIds> {
    LocalAiFamily::ALL
        .into_iter()
        .map(|family| InstallablePackIds {
            family,
            pack_ids: pack_ids(family),
        })
        .collect()
}

fn pack_ids(family: LocalAiFamily) -> Vec<String> {
    let ids = match family {
        LocalAiFamily::Segmentation => SEGMENTATION_PACKS,
        LocalAiFamily::Captioning => CAPTIONING_PACKS,
        LocalAiFamily::TextReplacement => TEXT_REPLACEMENT_PACKS,
    };
    ids.iter().map(|id| (*id).to_string()).collect()
}
use super::catalog::QWEN_PACK_ID;
