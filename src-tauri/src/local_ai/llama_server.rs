use super::manifest::{ArtifactKind, CapabilityPackManifest};
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(120);
const INFERENCE_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_HTTP_RESPONSE_BYTES: u64 = 8 * 1024 * 1024;

pub struct LlamaServerManager {
    running: Mutex<Option<RunningServer>>,
}

impl LlamaServerManager {
    pub fn new() -> Self {
        Self {
            running: Mutex::new(None),
        }
    }

    pub fn complete(
        &self,
        pack_dir: &Path,
        manifest: &CapabilityPackManifest,
        prompt: &str,
        images: &[&str],
        max_tokens: u32,
    ) -> Result<String, String> {
        let mut running = self
            .running
            .lock()
            .map_err(|error| format!("Failed to lock llama-server state: {error}"))?;
        let needs_start = match running.as_mut() {
            Some(server) if server.pack_dir == pack_dir => server
                .child
                .try_wait()
                .map_err(|error| format!("Failed to inspect llama-server: {error}"))?
                .is_some(),
            Some(_) => true,
            None => true,
        };
        if needs_start {
            *running = None;
            *running = Some(start_server(pack_dir, manifest)?);
        }
        let port = running.as_ref().expect("llama-server was started").port;
        let body = build_chat_request_with_images(prompt, images, max_tokens);
        let bytes = serde_json::to_vec(&body).map_err(|error| error.to_string())?;
        let response = http_request(
            port,
            "POST",
            "/v1/chat/completions",
            Some(&bytes),
            INFERENCE_TIMEOUT,
        );
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                *running = None;
                return Err(error);
            }
        };
        parse_chat_completion(&response)
    }
}

impl Default for LlamaServerManager {
    fn default() -> Self {
        Self::new()
    }
}

struct RunningServer {
    child: Child,
    port: u16,
    pack_dir: PathBuf,
}

impl Drop for RunningServer {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn start_server(
    pack_dir: &Path,
    manifest: &CapabilityPackManifest,
) -> Result<RunningServer, String> {
    let model = manifest
        .artifact(ArtifactKind::Model)
        .ok_or("Qwen pack has no model artifact.")?;
    let mmproj = manifest
        .artifact(ArtifactKind::Mmproj)
        .ok_or("Qwen pack has no mmproj artifact.")?;
    let executable = find_server_executable(&pack_dir.join("runtime"))
        .ok_or("Installed Qwen pack has no llama-server executable.")?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .map_err(|error| format!("Failed to reserve llama-server port: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| format!("Failed to read llama-server port: {error}"))?
        .port();
    drop(listener);
    let mut command = Command::new(&executable);
    command
        .current_dir(executable.parent().unwrap_or(pack_dir))
        .args([
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--model",
            &pack_dir.join(&model.file_name).to_string_lossy(),
            "--mmproj",
            &pack_dir.join(&mmproj.file_name).to_string_lossy(),
            "--ctx-size",
            "8192",
            "--parallel",
            "1",
            "--jinja",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let child = command
        .spawn()
        .map_err(|error| format!("Failed to launch llama-server: {error}"))?;
    let mut server = RunningServer {
        child,
        port,
        pack_dir: pack_dir.to_path_buf(),
    };
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    loop {
        if let Some(status) = server
            .child
            .try_wait()
            .map_err(|error| format!("Failed to inspect llama-server startup: {error}"))?
        {
            return Err(format!("llama-server exited during startup with {status}."));
        }
        if http_request(port, "GET", "/health", None, Duration::from_secs(1)).is_ok() {
            return Ok(server);
        }
        if Instant::now() >= deadline {
            return Err("llama-server did not become healthy within 120 seconds.".to_string());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

#[cfg(test)]
pub fn build_chat_request(prompt: &str, image: &str, max_tokens: u32) -> Value {
    build_chat_request_with_images(prompt, &[image], max_tokens)
}

fn build_chat_request_with_images(prompt: &str, images: &[&str], max_tokens: u32) -> Value {
    let mut content = vec![json!({"type": "text", "text": prompt})];
    content.extend(
        images
            .iter()
            .map(|image| json!({"type": "image_url", "image_url": {"url": image}})),
    );
    json!({
        "messages": [{"role": "user", "content": content}],
        "temperature": 0.1,
        "max_tokens": max_tokens,
        "stream": false
    })
}

pub fn parse_chat_completion(bytes: &[u8]) -> Result<String, String> {
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|error| format!("llama-server returned invalid JSON: {error}"))?;
    value["choices"][0]["message"]["content"]
        .as_str()
        .filter(|content| !content.trim().is_empty())
        .map(str::to_string)
        .ok_or_else(|| "llama-server response contained no assistant content.".to_string())
}

fn http_request(
    port: u16,
    method: &str,
    path: &str,
    body: Option<&[u8]>,
    timeout: Duration,
) -> Result<Vec<u8>, String> {
    let address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    let mut stream = TcpStream::connect_timeout(&address.into(), timeout)
        .map_err(|error| format!("llama-server connection failed: {error}"))?;
    stream
        .set_read_timeout(Some(timeout))
        .and_then(|_| stream.set_write_timeout(Some(timeout)))
        .map_err(|error| format!("Failed to configure llama-server timeout: {error}"))?;
    let body = body.unwrap_or_default();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream
        .write_all(request.as_bytes())
        .and_then(|_| stream.write_all(body))
        .map_err(|error| format!("Failed to write llama-server request: {error}"))?;
    let mut response = Vec::new();
    stream
        .take(MAX_HTTP_RESPONSE_BYTES)
        .read_to_end(&mut response)
        .map_err(|error| format!("Failed to read llama-server response: {error}"))?;
    let header_end = response
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("llama-server returned an invalid HTTP response.")?;
    let headers = String::from_utf8_lossy(&response[..header_end]);
    let status = headers
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or("llama-server returned an invalid HTTP status.")?;
    let response_body = &response[header_end + 4..];
    let decoded = if headers
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        decode_chunked(response_body)?
    } else {
        response_body.to_vec()
    };
    if !(200..300).contains(&status) {
        return Err(format!(
            "llama-server returned HTTP {status}: {}",
            String::from_utf8_lossy(&decoded)
        ));
    }
    Ok(decoded)
}

fn decode_chunked(mut bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    loop {
        let line_end = bytes
            .windows(2)
            .position(|window| window == b"\r\n")
            .ok_or("Invalid chunked llama-server response.")?;
        let size_text = std::str::from_utf8(&bytes[..line_end])
            .map_err(|_| "Invalid chunk size from llama-server.")?;
        let size = usize::from_str_radix(size_text.split(';').next().unwrap_or_default(), 16)
            .map_err(|_| "Invalid chunk size from llama-server.")?;
        bytes = &bytes[line_end + 2..];
        if size == 0 {
            return Ok(output);
        }
        if bytes.len() < size + 2 {
            return Err("Truncated chunked llama-server response.".to_string());
        }
        output.extend_from_slice(&bytes[..size]);
        bytes = &bytes[size + 2..];
    }
}

fn find_server_executable(root: &Path) -> Option<PathBuf> {
    let expected = if cfg!(target_os = "windows") {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    find_named_file(root, expected, 0)
}

fn find_named_file(root: &Path, expected: &str, depth: usize) -> Option<PathBuf> {
    if depth > 3 {
        return None;
    }
    for entry in std::fs::read_dir(root).ok()?.flatten() {
        let path = entry.path();
        if path.is_file() && path.file_name().and_then(|name| name.to_str()) == Some(expected) {
            return Some(path);
        }
        if path.is_dir() {
            if let Some(found) = find_named_file(&path, expected, depth + 1) {
                return Some(found);
            }
        }
    }
    None
}
