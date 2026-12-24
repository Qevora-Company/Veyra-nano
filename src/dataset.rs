//! Corpus ingestion utilities. Input is UTF-8 text, one document per line.
use std::{collections::HashSet,fs,io,path::Path};
#[derive(Debug,Clone)]pub struct Corpus{pub train:Vec<String>,pub validation:Vec<String>}
pub fn load_and_split(path:&Path,validation_percent:u8)->io::Result<Corpus>{
 if validation_percent==0||validation_percent>=100{return Err(io::Error::new(io::ErrorKind::InvalidInput,"validation percent must be 1..99"));}
 let raw=fs::read_to_string(path)?;let mut docs:Vec<String>=Vec::new();let mut seen:HashSet<String>=HashSet::new();
 for line in raw.lines(){let clean=line.split_whitespace().collect::<Vec<_>>().join(" ");if clean.chars().count()<20{continue;}if seen.insert(clean.clone()){docs.push(clean);}}
 if docs.len()<2{return Err(io::Error::new(io::ErrorKind::InvalidData,"need at least two unique documents of 20+ characters"));}
 // Deterministic hash ordering, then reserve at least one document for each partition.
 // For leakage-sensitive evaluation, split by source/domain before this utility.
 docs.sort_by_key(|d|d.bytes().fold(0xcbf29ce484222325u64,|h,b|(h^(b as u64)).wrapping_mul(0x100000001b3)));
 let validation_count=((docs.len()*validation_percent as usize)/100).max(1).min(docs.len()-1);
 let validation=docs.split_off(docs.len()-validation_count);
 let train=docs;
 if train.is_empty()||validation.is_empty(){return Err(io::Error::new(io::ErrorKind::InvalidData,"split produced an empty partition"));}
 Ok(Corpus{train,validation})
}
#[cfg(test)]mod tests{use super::*;#[test]fn cleans_and_splits(){let p=std::env::temp_dir().join("veyra-corpus.txt");fs::write(&p,(0..100).map(|i|format!("Document number {i} contains enough unique training text for validation purposes.\n")).collect::<String>()).unwrap();let c=load_and_split(&p,10).unwrap();assert!(!c.train.is_empty()&&!c.validation.is_empty());let _=fs::remove_file(p);}}
