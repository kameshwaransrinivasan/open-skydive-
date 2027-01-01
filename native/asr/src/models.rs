//! Model files: checked against the manifest's SHA-256 before anything is loaded, unpacked in memory (never to disk).
//! A file that fails its checksum is rejected and the sidecar reports a fatal error; it is never loaded.

use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};

pub struct Loaded {
    pub models: tinyasr::Models,
    pub lang: String,
    pub name: String,
    pub files: Vec<(String, String)>, // (file, sha256)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Reads `dir/manifest.json` and returns the gzipped bytes of each file after checking size and SHA-256.
fn checked(dir: &Path, manifest: &serde_json::Value, key: &str) -> Result<(String, Vec<u8>, String), String> {
    let entry = manifest.get("files").and_then(|f| f.get(key)).ok_or_else(|| format!("manifest.json has no entry for {key}"))?;
    let want = entry.get("sha256").and_then(|v| v.as_str()).ok_or_else(|| format!("manifest.json: {key} has no sha256"))?.to_lowercase();
    let bytes_want = entry.get("bytes").and_then(|v| v.as_u64());
    let path: PathBuf = dir.join(key);
    let data = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    if let Some(n) = bytes_want {
        if data.len() as u64 != n {
            return Err(format!("{key} is {} bytes, the manifest says {n}: refusing to load it", data.len()));
        }
    }
    let got = hex(&Sha256::digest(&data));
    if got != want {
        return Err(format!("{key} failed its checksum (SHA-256 {got}, expected {want}): refusing to load it"));
    }
    Ok((key.to_string(), data, got))
}

fn gunzip(name: &str, gz: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(gz).take(limit as u64 + 1).read_to_end(&mut out).map_err(|e| format!("{name}: {e}"))?;
    if out.len() > limit {
        return Err(format!("{name} unpacks to more than {limit} bytes: refusing it"));
    }
    Ok(out)
}

pub fn load(dir: &Path, threads: usize) -> Result<Loaded, String> {
    let mpath = dir.join("manifest.json");
    let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(&mpath).map_err(|e| format!("{}: {e}", mpath.display()))?)
        .map_err(|e| format!("manifest.json: {e}"))?;
    let asr_key = manifest.get("asr").and_then(|v| v.as_str()).ok_or("manifest.json: no asr file")?.to_string();
    let vad_key = manifest.get("vad").and_then(|v| v.as_str()).ok_or("manifest.json: no vad file")?.to_string();
    let lang = manifest.get("lang").and_then(|v| v.as_str()).ok_or("manifest.json: no lang")?.to_string();
    let name = manifest.get("name").and_then(|v| v.as_str()).unwrap_or(&asr_key).to_string();
    let (ak, agz, ash) = checked(dir, &manifest, &asr_key)?;
    let (vk, vgz, vsh) = checked(dir, &manifest, &vad_key)?;
    let asr = gunzip(&ak, &agz, 256 << 20)?;
    let vad = gunzip(&vk, &vgz, 32 << 20)?;
    let mut models = tinyasr::Models::load(tinyasr::Files { asr: &asr, vad: &vad }).map_err(|e| format!("TinyASR could not load the model: {e}"))?;
    models.set_threads(threads);
    if !models.langs().iter().any(|l| *l == lang) {
        return Err(format!("The model does not contain the configured language {lang} (it has {:?})", models.langs()));
    }
    Ok(Loaded { models, lang, name, files: vec![(ak, ash), (vk, vsh)] })
}
