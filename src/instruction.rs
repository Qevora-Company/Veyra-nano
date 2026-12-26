//! Supervised instruction-data ingestion. Input TSV: one prompt and one response per line.
use std::{fs, io, path::Path};

/// Convert UTF-8 TSV prompt/response pairs into a stable causal-LM chat stream.
/// This is SFT data preparation; train it with the normal next-token trainer.
pub fn prepare_tsv(input: &Path, output: &Path) -> io::Result<usize> {
    let raw = fs::read_to_string(input)?;
    let mut rows = Vec::new();
    for (index, line) in raw.lines().enumerate() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') { continue; }
        let (prompt, response) = line.split_once('\t').ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, format!("line {} must contain prompt<TAB>response", index + 1))
        })?;
        let prompt = prompt.trim();
        let response = response.trim();
        if prompt.is_empty() || response.is_empty() {
            return Err(io::Error::new(io::ErrorKind::InvalidData, format!("line {} has an empty prompt or response", index + 1)));
        }
        rows.push(format!("<|user|>\n{prompt}\n<|assistant|>\n{response}\n<|end|>"));
    }
    if rows.is_empty() {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "no valid instruction examples found"));
    }
    if let Some(parent) = output.parent() { fs::create_dir_all(parent)?; }
    fs::write(output, rows.join("\n"))?;
    Ok(rows.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats_prompt_response_pairs() {
        let root = std::env::temp_dir().join(format!("veyra-sft-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let input = root.join("pairs.tsv");
        let output = root.join("formatted.txt");
        fs::write(&input, "# prompt<TAB>response\nWhat is Rust?\tRust is a systems programming language.\n").unwrap();
        assert_eq!(prepare_tsv(&input, &output).unwrap(), 1);
        let text = fs::read_to_string(&output).unwrap();
        assert!(text.contains("<|user|>\nWhat is Rust?"));
        assert!(text.contains("<|assistant|>\nRust is a systems programming language."));
        assert!(text.ends_with("<|end|>"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_malformed_rows() {
        let root = std::env::temp_dir().join(format!("veyra-sft-invalid-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let input = root.join("bad.tsv");
        fs::write(&input, "missing separator").unwrap();
        assert!(prepare_tsv(&input, &root.join("out.txt")).is_err());
        let _ = fs::remove_dir_all(root);
    }
}


// Encode identical assistant-only examples for training and evaluation.
// Prompt and response are separate BPE segments to preserve the loss boundary.
pub fn encoded_examples(raw: &str, tok: &crate::tokenizer::BpeTokenizer, context: usize) -> Result<Vec<(Vec<u32>, usize)>, String> {
    let mut examples = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for (i, line) in raw.lines().enumerate() {
        if line.trim().is_empty() || line.trim_start().starts_with('#') { continue; }
        let (prompt, response) = line.split_once('\t').ok_or_else(|| format!("line {} must be prompt<TAB>response", i + 1))?;
        let (prompt, response) = (prompt.trim(), response.trim());
        if prompt.is_empty() || response.is_empty() { return Err(format!("empty instruction at line {}", i + 1)); }
        if !seen.insert((prompt, response)) { continue; }
        if ["<|user|>", "<|assistant|>", "<|end|>", "<|system|>"].iter().any(|marker| response.contains(*marker)) {
            return Err(format!("reserved response marker at line {}", i + 1));
        }
        let expanded = prompt.replace("\\n", "\n");
        let formatted=if expanded.starts_with("<|system|>\n") && expanded.contains("<|end|>\n<|user|>\n") {
            format!("{expanded}\n<|assistant|>\n")
        }else{format!("<|user|>\n{expanded}\n<|assistant|>\n")};
        let mut ids = tok.encode(&formatted);
        let prompt_len = ids.len();
        ids.extend(tok.encode(response));
        ids.extend(tok.encode("<|end|>"));
        if prompt_len == 0 || prompt_len >= ids.len() || ids.len() - 1 > context {
            return Err(format!("instruction at line {} exceeds context or is empty", i + 1));
        }
        examples.push((ids, prompt_len));
    }
    if examples.is_empty() { return Err("no instruction examples found".into()); }
    Ok(examples)
}
