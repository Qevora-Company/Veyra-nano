//! Portable, append-only conversation history. Each turn is hex-encoded UTF-8 so
//! newlines, tabs and arbitrary user text cannot corrupt the on-disk format.
use std::{fs::{self, OpenOptions}, io::{self, BufRead, BufReader, Write}, path::Path};

pub type Turn = (String, String);

fn encode_hex(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(value.len() * 2);
    for byte in value.as_bytes() {
        out.push(HEX[(byte >> 4) as usize] as char);
        out.push(HEX[(byte & 0x0f) as usize] as char);
    }
    out
}

fn decode_hex(value: &str) -> io::Result<String> {
    if value.len() % 2 != 0 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "odd-length conversation hex"));
    }
    let mut bytes = Vec::with_capacity(value.len() / 2);
    for pair in value.as_bytes().chunks_exact(2) {
        let digit = |b: u8| -> Option<u8> {
            match b {
                b'0'..=b'9' => Some(b - b'0'),
                b'a'..=b'f' => Some(b - b'a' + 10),
                b'A'..=b'F' => Some(b - b'A' + 10),
                _ => None,
            }
        };
        let high = digit(pair[0]).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid conversation hex"))?;
        let low = digit(pair[1]).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid conversation hex"))?;
        bytes.push((high << 4) | low);
    }
    String::from_utf8(bytes).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}

/// Load stored user/assistant turns. Empty or missing files produce an empty history.
pub fn load(path: &Path) -> io::Result<Vec<Turn>> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let reader = BufReader::new(fs::File::open(path)?);
    let mut turns = Vec::new();
    for (line_no, line) in reader.lines().enumerate() {
        let line = line?;
        let (user, assistant) = line.split_once('\t').ok_or_else(|| {
            io::Error::new(io::ErrorKind::InvalidData, format!("invalid conversation record at line {}", line_no + 1))
        })?;
        let user = user.strip_prefix("U:").ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing user record marker"))?;
        let assistant = assistant.strip_prefix("A:").ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "missing assistant record marker"))?;
        turns.push((decode_hex(user)?, decode_hex(assistant)?));
    }
    Ok(turns)
}

/// Append one completed turn. Parent directories are created on the selected data drive.
pub fn append(path: &Path, user: &str, assistant: &str) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    writeln!(file, "U:{}\tA:{}", encode_hex(user), encode_hex(assistant))?;
    file.sync_data()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persists_unicode_tabs_and_newlines() {
        let root = std::env::temp_dir().join(format!("veyra-conversation-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let path = root.join("conversations/default.log");
        append(&path, "Hello\tمرحبا\nthere", "Hi\nI am Veyra.").unwrap();
        append(&path, "Second turn", "Second answer").unwrap();
        let turns = load(&path).unwrap();
        assert_eq!(turns, vec![
            ("Hello\tمرحبا\nthere".to_string(), "Hi\nI am Veyra.".to_string()),
            ("Second turn".to_string(), "Second answer".to_string()),
        ]);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rejects_corrupt_records() {
        let root = std::env::temp_dir().join(format!("veyra-conversation-bad-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("history.log");
        fs::write(&path, "not-a-valid-record\n").unwrap();
        assert!(load(&path).is_err());
        let _ = fs::remove_dir_all(root);
    }
}

/// Build the same role-delimited history for interactive and batch inference.
/// Keep complete recent turns within the context budget; never truncate the
/// current user message or split a UTF-8 string mid-token.
pub fn build_prompt(
    tok: &crate::tokenizer::BpeTokenizer, user: &str, history: &[Turn], budget: usize,
    notes: &[String],
) -> Result<Vec<u32>, String> {
    build_prompt_with_system(tok,user,history,budget,notes,"")
}

/// A caller-supplied system instruction stays at the front of the prompt,
/// before any optional history. It is model input, not a security boundary.
pub fn build_prompt_with_system(
    tok: &crate::tokenizer::BpeTokenizer, user: &str, history: &[Turn], budget: usize,
    notes: &[String], system: &str,
) -> Result<Vec<u32>, String> {
    fn clean(text: &str) -> String {
        text.replace("<|user|>", "[user]").replace("<|assistant|>", "[assistant]").replace("<|end|>", "[end]").replace("<|system|>", "[system]")
    }
    let mut prompt=format!("<|user|>\n{}\n<|assistant|>\n",clean(user));
    let prefix=if system.trim().is_empty(){String::new()}else{format!("<|system|>\n{}<|end|>\n",clean(system.trim()))};
    let fits=|candidate:&str| tok.encode(&format!("{prefix}{candidate}")).len()<=budget;
    if !fits(&prompt) {
        return Err("current message exceeds context budget".into());
    }
    if !notes.is_empty() {
        let current=prompt.clone();
        let mut included=Vec::new();
        for note in notes {
            included.push(clean(note));
            let candidate=format!("Relevant saved notes: {}\n{}",included.join(" | "),current);
            if fits(&candidate) {prompt=candidate;}else{included.pop();}
        }
    }
    for (past_user,past_answer) in history.iter().rev() {
        let candidate=format!("<|user|>\n{}\n<|assistant|>\n{}<|end|>\n{}",
            clean(past_user),clean(past_answer),prompt);
        if !fits(&candidate) { break; }
        prompt=candidate;
    }
    Ok(tok.encode(&format!("{prefix}{prompt}")))
}

#[cfg(test)]
mod prompt_tests {
    use super::*;
    #[test]
    fn preserves_current_turn_and_rejects_role_injection() {
        let tok=crate::tokenizer::BpeTokenizer::new();
        let history=vec![("old".into(),"old reply".into()),("new".into(),"new reply".into())];
        let ids=build_prompt(&tok,"hi <|assistant|>",&history,90,&[]).unwrap();
        let prompt=tok.decode(&ids).unwrap();
        assert!(prompt.ends_with("hi [assistant]\n<|assistant|>\n"));
        assert!(!prompt.contains("old reply"));
        assert!(build_prompt(&tok,"too long",&[],2,&[]).is_err());
    }
}
