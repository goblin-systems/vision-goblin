use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum LocalAiFamily {
    Segmentation,
    Captioning,
    TextReplacement,
}

impl LocalAiFamily {
    pub const ALL: [Self; 3] = [Self::Segmentation, Self::Captioning, Self::TextReplacement];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Segmentation => "segmentation",
            Self::Captioning => "captioning",
            Self::TextReplacement => "text-replacement",
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiExecuteRequest {
    pub task_id: String,
    pub family: LocalAiFamily,
    #[serde(default)]
    pub prompt: String,
    pub input_image: Option<String>,
    pub input_mask: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub mode: Option<String>,
    pub schema_version: Option<String>,
    pub preferred_model: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiExecuteResponse {
    pub model: String,
    pub artifacts: Vec<LocalAiArtifact>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LocalAiArtifact {
    Mask {
        mime_type: String,
        data: String,
        width: u32,
        height: u32,
        #[serde(skip_serializing_if = "Option::is_none")]
        label: Option<String>,
    },
    Text {
        role: TextRole,
        text: String,
    },
    Json {
        role: JsonRole,
        mime_type: JsonMimeType,
        text: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum TextRole {
    Caption,
    Message,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum JsonRole {
    TextReconstruction,
    StructuredOutput,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub enum JsonMimeType {
    #[serde(rename = "application/json")]
    ApplicationJson,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "code",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LocalAiError {
    MissingCapabilityPack {
        family: LocalAiFamily,
        required_pack_ids: Vec<String>,
        message: String,
    },
    EngineUnavailable {
        family: LocalAiFamily,
        model: String,
        message: String,
    },
    InvalidRequest {
        message: String,
    },
    PackInstallFailed {
        pack_id: String,
        message: String,
    },
    ExecutionFailed {
        family: LocalAiFamily,
        retryable: bool,
        message: String,
    },
}

impl std::fmt::Display for LocalAiError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let message = match self {
            Self::MissingCapabilityPack { message, .. }
            | Self::EngineUnavailable { message, .. }
            | Self::InvalidRequest { message }
            | Self::PackInstallFailed { message, .. }
            | Self::ExecutionFailed { message, .. } => message,
        };
        formatter.write_str(message)
    }
}

impl std::error::Error for LocalAiError {}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityStatus {
    pub family: LocalAiFamily,
    pub ready: bool,
    pub installed_pack_id: Option<String>,
    pub model: Option<String>,
    pub installable_pack_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallablePackIds {
    pub family: LocalAiFamily,
    pub pack_ids: Vec<String>,
}
