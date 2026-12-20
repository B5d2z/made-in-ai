use napi::{Error, Result};
use napi_derive::napi;
use std::collections::hash_map::DefaultHasher;
use std::collections::HashSet;
use std::fs::File;
use std::hash::{Hash, Hasher};
use std::io::{BufRead, BufReader};

#[napi(object)]
pub struct DatasetReport {
    pub rows: u32,
    pub invalid: u32,
    pub empty: u32,
    pub duplicates: u32,
    pub quality: u32,
    pub first_error: Option<String>,
}

#[napi]
pub fn analyze_jsonl(path: String) -> Result<DatasetReport> {
    let file = File::open(&path).map_err(|e| Error::from_reason(e.to_string()))?;
    let (mut rows, mut invalid, mut empty, mut duplicates) = (0u32, 0u32, 0u32, 0u32);
    let mut seen: HashSet<u64> = HashSet::new();
    let mut first_error: Option<String> = None;

    for (i, line) in BufReader::new(file).lines().enumerate() {
        let line = line.map_err(|e| Error::from_reason(e.to_string()))?;
        let t = line.trim();
        if t.is_empty() {
            continue;
        }
        rows += 1;
        match serde_json::from_str::<serde_json::Value>(t) {
            Ok(v) => {
                if v.as_object().map_or(true, |o| o.is_empty()) {
                    empty += 1;
                }
                let mut h = DefaultHasher::new();
                t.hash(&mut h);
                if !seen.insert(h.finish()) {
                    duplicates += 1;
                }
            }
            Err(e) => {
                invalid += 1;
                if first_error.is_none() {
                    first_error = Some(format!("السطر {}: {}", i + 1, e));
                }
            }
        }
    }
    let good = rows.saturating_sub(invalid + empty + duplicates);
    let quality = if rows == 0 { 0 } else { ((good as f64 / rows as f64) * 100.0).round() as u32 };
    Ok(DatasetReport { rows, invalid, empty, duplicates, quality, first_error })
}

#[napi]
pub fn estimate_params(layers: u32, hidden: u32) -> f64 {
    12.0 * layers as f64 * (hidden as f64).powi(2)
}
