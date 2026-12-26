use super::dto::LocalAiFamily;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityPackManifest {
    pub schema_version: u32,
    pub id: String,
    pub version: String,
    pub families: Vec<LocalAiFamily>,
    pub model: String,
    #[serde(default)]
    pub dependencies: Vec<String>,
    #[serde(default)]
    pub provenance: String,
    pub artifacts: Vec<PackArtifact>,
    pub licenses: Vec<LicenseMetadata>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackArtifact {
    pub kind: ArtifactKind,
    pub install_method: InstallMethod,
    pub file_name: String,
    pub url: String,
    pub sha256: String,
    pub size_bytes: u64,
    pub license_id: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ArtifactKind {
    Model,
    Mmproj,
    Runtime,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InstallMethod {
    Raw,
    Zip,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseMetadata {
    pub id: String,
    pub name: String,
    pub spdx_id: String,
    pub url: String,
    pub requires_acceptance: bool,
}

impl CapabilityPackManifest {
    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version != 2 {
            return Err(format!(
                "Unsupported capability pack schema version {}.",
                self.schema_version
            ));
        }
        validate_identifier("pack ID", &self.id)?;
        validate_identifier("pack version", &self.version)?;
        if self.families.is_empty() || self.model.trim().is_empty() || self.artifacts.is_empty() {
            return Err("Capability pack families, model, and artifacts are required.".to_string());
        }
        for dependency in &self.dependencies {
            validate_identifier("dependency pack ID", dependency)?;
        }
        for license in &self.licenses {
            validate_identifier("license ID", &license.id)?;
            if license.name.trim().is_empty()
                || license.spdx_id.trim().is_empty()
                || !license.url.starts_with("https://")
            {
                return Err("Capability pack license metadata is incomplete.".to_string());
            }
        }
        for artifact in &self.artifacts {
            validate_identifier("artifact file name", &artifact.file_name)?;
            if artifact.size_bytes == 0
                || artifact.sha256.len() != 64
                || !artifact.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
            {
                return Err("Capability artifact requires size and a valid SHA-256.".to_string());
            }
            if !self
                .licenses
                .iter()
                .any(|license| license.id == artifact.license_id)
            {
                return Err(format!(
                    "Capability artifact references unknown license '{}'.",
                    artifact.license_id
                ));
            }
            validate_immutable_url(&artifact.url)?;
        }
        Ok(())
    }

    pub fn artifact(&self, kind: ArtifactKind) -> Option<&PackArtifact> {
        self.artifacts.iter().find(|artifact| artifact.kind == kind)
    }
}

fn validate_identifier(label: &str, value: &str) -> Result<(), String> {
    if value.is_empty()
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err(format!("Invalid capability {label} '{value}'."));
    }
    Ok(())
}

fn validate_immutable_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("https://") || lower.contains('#') {
        return Err("Capability artifact URL must be immutable HTTPS.".to_string());
    }
    if let Some((base, query)) = lower.split_once('?') {
        if query != "download=true" || !is_pinned_hugging_face_url(base) {
            return Err("Capability artifact URL has an unsafe query string.".to_string());
        }
    }
    if ["/latest/", "/main/", "/master/", "/resolve/main/"]
        .iter()
        .any(|segment| lower.contains(segment))
    {
        return Err("Capability artifact URL must not use a moving revision.".to_string());
    }
    Ok(())
}

fn is_pinned_hugging_face_url(url: &str) -> bool {
    if !url.starts_with("https://huggingface.co/") {
        return false;
    }
    let Some((_, revision_and_file)) = url.split_once("/resolve/") else {
        return false;
    };
    let revision = revision_and_file.split('/').next().unwrap_or_default();
    revision.len() == 40 && revision.bytes().all(|byte| byte.is_ascii_hexdigit())
}
