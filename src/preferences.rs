//! Checked pairwise preference ingestion. Only explicitly approved data is used.
use crate::tokenizer::BpeTokenizer;
use serde::Deserialize;
use std::{collections::HashMap,io::BufRead,path::Path};

#[derive(Deserialize)]
struct Row{prompt:String,chosen:String,rejected:String,#[serde(default)] approved:bool,source:String}
pub struct Pair{pub chosen:Vec<u32>,pub rejected:Vec<u32>,pub prompt_len:usize}
fn clean(text:&str)->bool{
    !text.trim().is_empty()&&text.len()<=8000&&!["<|user|>","<|assistant|>","<|end|>"].iter().any(|m|text.contains(*m))
}
pub fn load(path:&Path,tok:&BpeTokenizer,context:usize)->Result<Vec<Pair>,Box<dyn std::error::Error>>{
    let mut result=Vec::new();
    let mut seen=HashMap::new();
    for (i,line) in std::io::BufReader::new(std::fs::File::open(path)?).lines().enumerate(){
        let line=line?;
        if line.trim().is_empty(){continue;}
        let row:Row=serde_json::from_str(&line).map_err(|e|format!("Preference line {}: {e}",i+1))?;
        if !row.approved{continue;}
        let prompt=row.prompt.trim();
        let chosen=row.chosen.trim();
        let rejected=row.rejected.trim();
        if !clean(prompt)||!clean(chosen)||!clean(rejected)||chosen==rejected||row.source.trim().is_empty(){return Err(format!("Invalid preference at line {}",i+1).into());}
        let key=prompt.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        let pair_key=(chosen.to_owned(),rejected.to_owned());
        if let Some(previous)=seen.insert(key,pair_key.clone()){
            if previous!=pair_key{return Err(format!("Conflicting preferences at line {}",i+1).into());}
            continue;
        }
        let prefix=tok.encode(&format!("<|user|>\n{prompt}\n<|assistant|>\n"));
        let prompt_len=prefix.len();
        let encode=|answer:&str|{let mut ids=prefix.clone();ids.extend(tok.encode(answer));ids.extend(tok.encode("<|end|>"));ids};
        let chosen=encode(chosen);
        let rejected=encode(rejected);
        if chosen.len()-1>context||rejected.len()-1>context{return Err(format!("Preference at line {} exceeds context",i+1).into());}
        result.push(Pair{chosen,rejected,prompt_len});
    }
    if result.is_empty(){return Err("No approved preference pairs".into());}
    Ok(result)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn shared_prompt_and_distinct_targets(){
        let root=std::env::temp_dir().join(format!("veyra-preferences-{}.jsonl",std::process::id()));
        std::fs::write(&root,r#"{"prompt":"Hi","chosen":"Hello","rejected":"garbage","approved":true,"source":"test"}"#).unwrap();
        let tok=BpeTokenizer::new();
        let pairs=load(&root,&tok,128).unwrap();
        assert_eq!(pairs.len(),1);
        assert_eq!(pairs[0].chosen[..pairs[0].prompt_len],pairs[0].rejected[..pairs[0].prompt_len]);
        assert_ne!(pairs[0].chosen,pairs[0].rejected);
        assert!(load(&root,&tok,4).is_err());
        let _=std::fs::remove_file(root);
    }
}
