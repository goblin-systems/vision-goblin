use super::catalog;
use super::dto::LocalAiError;
use super::manifest::{CapabilityPackManifest, InstallMethod, PackArtifact};
use crate::package_install::{download_verified_archive_with_progress, extract_zip_archive};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallReceipt {
    pack_id: String,
    version: String,
    manifest_sha256: String,
    artifacts: Vec<ReceiptArtifact>,
    licenses: Vec<super::manifest::LicenseMetadata>,
}

#[derive(Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReceiptArtifact {
    file_name: String,
    sha256: String,
    size_bytes: u64,
}

pub trait ArtifactDownloader: Send + Sync {
    fn download(
        &self,
        artifact: &PackArtifact,
        destination: &Path,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String>;
}

pub struct NetworkArtifactDownloader;

impl ArtifactDownloader for NetworkArtifactDownloader {
    fn download(
        &self,
        artifact: &PackArtifact,
        destination: &Path,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String> {
        download_verified_archive_with_progress(
            &artifact.url,
            &artifact.sha256,
            Some(artifact.size_bytes),
            destination,
            on_progress,
        )
    }
}

pub fn install_with_progress(
    packs_dir: &Path,
    manifest: &CapabilityPackManifest,
    license_accepted: bool,
    on_progress: &mut dyn FnMut(u64, u64, &PackArtifact),
) -> Result<(), LocalAiError> {
    install_with_downloader_and_progress(
        packs_dir,
        manifest,
        license_accepted,
        &NetworkArtifactDownloader,
        on_progress,
    )
}

pub fn install_with_downloader(
    packs_dir: &Path,
    manifest: &CapabilityPackManifest,
    license_accepted: bool,
    downloader: &dyn ArtifactDownloader,
) -> Result<(), LocalAiError> {
    install_with_downloader_and_progress(
        packs_dir,
        manifest,
        license_accepted,
        downloader,
        &mut |_, _, _| {},
    )
}

pub fn install_with_downloader_and_progress(
    packs_dir: &Path,
    manifest: &CapabilityPackManifest,
    license_accepted: bool,
    downloader: &dyn ArtifactDownloader,
    on_progress: &mut dyn FnMut(u64, u64, &PackArtifact),
) -> Result<(), LocalAiError> {
    manifest
        .validate()
        .map_err(|message| install_error(manifest, message))?;
    if manifest
        .licenses
        .iter()
        .any(|license| license.requires_acceptance)
        && !license_accepted
    {
        return Err(install_error(
            manifest,
            "The capability pack licenses must be accepted before installation.".to_string(),
        ));
    }
    std::fs::create_dir_all(packs_dir).map_err(|error| {
        install_error(
            manifest,
            format!("Failed to create capability pack directory: {error}"),
        )
    })?;
    let destination = packs_dir.join(&manifest.id).join(&manifest.version);
    if destination.exists() {
        return Err(install_error(
            manifest,
            format!(
                "Capability pack is already installed at {}",
                destination.display()
            ),
        ));
    }
    let parent = destination.parent().expect("pack version has a parent");
    std::fs::create_dir_all(parent).map_err(|error| {
        install_error(
            manifest,
            format!("Failed to create pack directory: {error}"),
        )
    })?;
    let staging = parent.join(format!(
        ".installing-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    let result = stage_pack(&staging, manifest, downloader, on_progress).and_then(|_| {
        std::fs::rename(&staging, &destination)
            .map_err(|error| format!("Failed to atomically activate capability pack: {error}"))
    });
    if let Err(message) = result {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(install_error(manifest, message));
    }
    Ok(())
}

fn stage_pack(
    staging: &Path,
    manifest: &CapabilityPackManifest,
    downloader: &dyn ArtifactDownloader,
    on_progress: &mut dyn FnMut(u64, u64, &PackArtifact),
) -> Result<(), String> {
    std::fs::create_dir_all(staging)
        .map_err(|error| format!("Failed to create capability staging directory: {error}"))?;
    let total = manifest
        .artifacts
        .iter()
        .map(|artifact| artifact.size_bytes)
        .sum();
    let mut completed = 0;
    for artifact in &manifest.artifacts {
        let mut artifact_progress = |downloaded: u64, _total: Option<u64>| {
            on_progress(completed + downloaded, total, artifact);
        };
        match artifact.install_method {
            InstallMethod::Raw => downloader.download(
                artifact,
                &staging.join(&artifact.file_name),
                &mut artifact_progress,
            )?,
            InstallMethod::Zip => {
                let archive = staging.join(&artifact.file_name);
                downloader.download(artifact, &archive, &mut artifact_progress)?;
                extract_zip_archive(&archive, &staging.join("runtime"))?;
                std::fs::remove_file(archive)
                    .map_err(|error| format!("Failed to remove staged runtime archive: {error}"))?;
            }
        }
        completed += artifact.size_bytes;
    }
    write_metadata(staging, manifest)
}

pub fn read_verified_manifest(destination: &Path) -> Result<CapabilityPackManifest, String> {
    let manifest_bytes = std::fs::read(destination.join("manifest.json"))
        .map_err(|error| format!("Failed to read installed pack manifest: {error}"))?;
    let receipt_bytes = std::fs::read(destination.join("install-receipt.json"))
        .map_err(|error| format!("Failed to read installed pack receipt: {error}"))?;
    let manifest: CapabilityPackManifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|error| format!("Invalid installed pack manifest: {error}"))?;
    let receipt: InstallReceipt = serde_json::from_slice(&receipt_bytes)
        .map_err(|error| format!("Invalid installed pack receipt: {error}"))?;
    let actual_manifest_sha = format!("{:x}", Sha256::digest(&manifest_bytes));
    if receipt.pack_id != manifest.id
        || receipt.version != manifest.version
        || receipt.manifest_sha256 != actual_manifest_sha
        || receipt.artifacts != receipt_artifacts(&manifest)
        || receipt.licenses != manifest.licenses
    {
        return Err("Installed capability pack integrity receipt does not match.".to_string());
    }
    let backend = manifest.version.rsplit('-').next().unwrap_or("auto");
    let trusted = catalog::find(&manifest.id, Some(backend))?;
    if manifest != trusted {
        return Err(
            "Installed capability pack does not match the curated native catalog.".to_string(),
        );
    }
    verify_installed_files(destination, &manifest)?;
    Ok(manifest)
}

fn verify_installed_files(
    destination: &Path,
    manifest: &CapabilityPackManifest,
) -> Result<(), String> {
    for artifact in &manifest.artifacts {
        if artifact.install_method == InstallMethod::Raw {
            let path = destination.join(&artifact.file_name);
            let size = std::fs::metadata(&path)
                .map_err(|error| {
                    format!(
                        "Installed artifact {} is unavailable: {error}",
                        path.display()
                    )
                })?
                .len();
            if size != artifact.size_bytes {
                return Err(format!(
                    "Installed artifact {} has an invalid size.",
                    path.display()
                ));
            }
        }
    }
    Ok(())
}

fn write_metadata(destination: &Path, manifest: &CapabilityPackManifest) -> Result<(), String> {
    let manifest_bytes = serde_json::to_vec_pretty(manifest).map_err(|error| error.to_string())?;
    let receipt = InstallReceipt {
        pack_id: manifest.id.clone(),
        version: manifest.version.clone(),
        manifest_sha256: format!("{:x}", Sha256::digest(&manifest_bytes)),
        artifacts: receipt_artifacts(manifest),
        licenses: manifest.licenses.clone(),
    };
    let receipt_bytes = serde_json::to_vec_pretty(&receipt).map_err(|error| error.to_string())?;
    std::fs::write(destination.join("manifest.json"), manifest_bytes)
        .and_then(|_| std::fs::write(destination.join("install-receipt.json"), receipt_bytes))
        .map_err(|error| format!("Failed to retain capability pack metadata: {error}"))
}

fn receipt_artifacts(manifest: &CapabilityPackManifest) -> Vec<ReceiptArtifact> {
    manifest
        .artifacts
        .iter()
        .map(|artifact| ReceiptArtifact {
            file_name: artifact.file_name.clone(),
            sha256: artifact.sha256.clone(),
            size_bytes: artifact.size_bytes,
        })
        .collect()
}

fn install_error(manifest: &CapabilityPackManifest, message: String) -> LocalAiError {
    LocalAiError::PackInstallFailed {
        pack_id: manifest.id.clone(),
        message,
    }
}
