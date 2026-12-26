pub mod burn_runtime;
pub mod transformer;
pub mod tokenizer;
pub mod dataset;
pub mod instruction;
pub mod conversation;
pub mod preferences;
use std::{io, path::{Path, PathBuf}};

pub struct Storage { pub root: PathBuf }
impl Storage {
    pub fn open(root: impl AsRef<Path>) -> io::Result<Self> {
        let root = root.as_ref().to_path_buf();
        for dir in ["models", "memory", "datasets", "tokenizers", "conversations"] { std::fs::create_dir_all(root.join(dir))?; }
        Ok(Self { root })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
}
