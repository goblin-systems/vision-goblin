use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::Path;

pub(crate) fn download_verified_archive(
    url: &str,
    expected_sha256: &str,
    expected_size: Option<u64>,
    destination: &Path,
) -> Result<(), String> {
    download_verified_archive_with_progress(
        url,
        expected_sha256,
        expected_size,
        destination,
        &mut |_, _| {},
    )
}

pub(crate) fn download_verified_archive_with_progress(
    url: &str,
    expected_sha256: &str,
    expected_size: Option<u64>,
    destination: &Path,
    on_progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<(), String> {
    let partial = destination.with_extension("download.partial");
    let _ = std::fs::remove_file(&partial);
    let result = download_to_partial(url, expected_sha256, expected_size, &partial, on_progress);
    if let Err(error) = result {
        let _ = std::fs::remove_file(&partial);
        return Err(error);
    }
    if destination.exists() {
        std::fs::remove_file(destination)
            .map_err(|error| format!("Failed to replace downloaded archive: {error}"))?;
    }
    std::fs::rename(&partial, destination)
        .map_err(|error| format!("Failed to activate downloaded archive: {error}"))
}

fn download_to_partial(
    url: &str,
    expected_sha256: &str,
    expected_size: Option<u64>,
    destination: &Path,
    on_progress: &mut dyn FnMut(u64, Option<u64>),
) -> Result<(), String> {
    let mut response = ureq::get(url)
        .call()
        .map_err(|error| format!("Package download failed: {error}"))?;
    let mut reader = response.body_mut().as_reader();
    let mut output = std::fs::File::create(destination)
        .map_err(|error| format!("Failed to create package archive: {error}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let count = reader
            .read(&mut buffer)
            .map_err(|error| format!("Package download stream failed: {error}"))?;
        if count == 0 {
            break;
        }
        downloaded += count as u64;
        output
            .write_all(&buffer[..count])
            .map_err(|error| format!("Failed to write package archive: {error}"))?;
        hasher.update(&buffer[..count]);
        on_progress(downloaded, expected_size);
    }
    output
        .sync_all()
        .map_err(|error| format!("Failed to sync package archive: {error}"))?;

    if let Some(expected) = expected_size {
        if downloaded != expected {
            return Err(format!(
                "Package size mismatch. Expected {expected} bytes, got {downloaded}."
            ));
        }
    }
    let actual = format!("{:x}", hasher.finalize());
    if actual != expected_sha256.to_ascii_lowercase() {
        return Err(format!(
            "Package SHA-256 mismatch. Expected {expected_sha256}, got {actual}."
        ));
    }
    Ok(())
}

pub(crate) fn extract_zip_archive(archive_path: &Path, destination: &Path) -> Result<(), String> {
    std::fs::create_dir_all(destination)
        .map_err(|error| format!("Failed to create package staging directory: {error}"))?;
    let file = std::fs::File::open(archive_path)
        .map_err(|error| format!("Failed to open package archive: {error}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| format!("Failed to read package archive: {error}"))?;
    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|error| format!("Failed to read package archive entry: {error}"))?;
        let relative = entry
            .enclosed_name()
            .ok_or("Package archive contains an unsafe path.")?
            .to_path_buf();
        reject_link_entry(entry.unix_mode())?;
        let output_path = destination.join(relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&output_path).map_err(|error| error.to_string())?;
            continue;
        }
        if let Some(parent) = output_path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let mut output = std::fs::File::create(&output_path)
            .map_err(|error| format!("Failed to extract {}: {error}", output_path.display()))?;
        std::io::copy(&mut entry, &mut output)
            .map_err(|error| format!("Failed to extract {}: {error}", output_path.display()))?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&output_path, std::fs::Permissions::from_mode(mode))
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

fn reject_link_entry(mode: Option<u32>) -> Result<(), String> {
    const FILE_TYPE_MASK: u32 = 0o170000;
    const SYMLINK: u32 = 0o120000;
    if mode.map(|value| value & FILE_TYPE_MASK) == Some(SYMLINK) {
        Err("Package archive contains an unsafe symbolic link.".to_string())
    } else {
        Ok(())
    }
}
