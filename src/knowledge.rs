//! User-approved, cited local research and hybrid retrieval. No remote model
//! is used. Index embeddings are recomputed if the checkpoint/data change.
use burn::prelude::Device;
use serde::{Deserialize,Serialize};
use sha2::{Digest,Sha256};
use std::{collections::HashSet,fs::{self,File},io::{BufRead,BufReader,Read,Write},path::Path};
use veyra_nano::{tokenizer::BpeTokenizer,transformer::VeyraNano};

const MAX_DOCS:usize=1000;
#[derive(Clone,Serialize,Deserialize)]
pub struct Document{pub title:String,pub url:String,pub text:String,#[serde(default)]pub approved:bool}
#[derive(Serialize,Deserialize)]
struct Index{fingerprint:String,vectors:Vec<Vec<f32>>}
fn hash_file(path:&Path)->Result<String,Box<dyn std::error::Error>>{
    let mut file=File::open(path)?;
    let mut hash=Sha256::new();
    let mut buffer=[0u8;65536];
    loop{let n=file.read(&mut buffer)?;if n==0{break;}hash.update(&buffer[..n]);}
    Ok(format!("{:x}",hash.finalize()))
}
fn valid(doc:&Document)->bool{
    doc.approved&&!doc.title.trim().is_empty()&&doc.title.len()<=300&&
    doc.url.starts_with("https://")&&!doc.url.chars().any(char::is_whitespace)&&doc.url.len()<=2000&&
    !doc.text.trim().is_empty()&&doc.text.len()<=8192
}
fn load(path:&Path)->Result<Vec<Document>,Box<dyn std::error::Error>>{
    let mut docs=Vec::new();
    if !path.exists(){return Ok(docs);}
    let mut seen=HashSet::new();
    for line in BufReader::new(File::open(path)?).lines(){
        let row=line?;
        if row.trim().is_empty(){continue;}
        let doc:Document=serde_json::from_str(&row)?;
        if !doc.approved{continue;}
        if !valid(&doc){return Err("Invalid approved research document; HTTPS URL, title and bounded text required".into());}
        if seen.insert((doc.url.clone(),doc.text.clone())){docs.push(doc);}
        if docs.len()>MAX_DOCS{return Err("Research store exceeds 1000 documents; divide into separate homes".into());}
    }
    Ok(docs)
}
pub fn import(home:&Path,path:&Path)->Result<usize,Box<dyn std::error::Error>>{
    let new=load(path)?;
    if new.is_empty(){return Err("No approved research entries".into());}
    let dir=home.join("knowledge");
    fs::create_dir_all(&dir)?;
    let db=dir.join("documents.jsonl");
    let mut docs=load(&db)?;
    let mut seen:HashSet<_>=docs.iter().map(|d|(d.url.clone(),d.text.clone())).collect();
    let previous=docs.len();
    for doc in new{if seen.insert((doc.url.clone(),doc.text.clone())){docs.push(doc);}}
    if docs.len()>MAX_DOCS{return Err("Research store limit exceeded".into());}
    let tmp=dir.join("documents.tmp");
    let mut output=File::create(&tmp)?;
    for doc in &docs{serde_json::to_writer(&mut output,doc)?;writeln!(output)?;}
    output.sync_all()?;drop(output);
    fs::rename(&tmp,&db)?;
    Ok(docs.len()-previous)
}
fn words(text:&str)->HashSet<String>{text.split(|c:char|!c.is_alphanumeric()).filter(|s|s.chars().count()>2).map(str::to_lowercase).collect()}
fn cosine(a:&[f32],b:&[f32])->f32{if a.len()!=b.len(){return -1.0;}a.iter().zip(b).map(|(x,y)|x*y).sum()}
fn encode(tok:&BpeTokenizer,model:&VeyraNano,device:&Device,text:&str)->Result<Vec<f32>,String>{
    let mut ids=tok.encode(text);
    ids.truncate(model.context_length().min(256));
    model.contextual_embedding(&ids,device)
}
pub struct Knowledge{docs:Vec<Document>,vectors:Vec<Vec<f32>>}
impl Knowledge{
    pub fn empty()->Self{Self{docs:vec![],vectors:vec![]}}
    pub fn open(home:&Path,checkpoint:&Path,tokenizer_path:&Path,tok:&BpeTokenizer,model:&VeyraNano,device:&Device)->Result<Self,Box<dyn std::error::Error>>{
        let dir=home.join("knowledge");
        let data=dir.join("documents.jsonl");
        let docs=load(&data)?;
        if docs.is_empty(){return Ok(Self{docs,vectors:vec![]});}
        let fingerprint=format!("v1:{}:{}:{}",hash_file(checkpoint)?,hash_file(tokenizer_path)?,hash_file(&data)?);
        let cache=dir.join("index.json");
        if let Ok(raw)=fs::read_to_string(&cache){
            if let Ok(index)=serde_json::from_str::<Index>(&raw){
                if index.fingerprint==fingerprint&&index.vectors.len()==docs.len()&&index.vectors.iter().all(|v|!v.is_empty()&&v.iter().all(|n|n.is_finite())){
                    return Ok(Self{docs,vectors:index.vectors});
                }
            }
        }
        let mut vectors=Vec::with_capacity(docs.len());
        for doc in &docs{vectors.push(encode(tok,model,device,&format!("{}\n{}",doc.title,doc.text))?);}
        let tmp=dir.join("index.tmp");
        let mut file=File::create(&tmp)?;
        serde_json::to_writer(&mut file,&Index{fingerprint,vectors:vectors.clone()})?;
        file.sync_all()?;drop(file);fs::rename(tmp,cache)?;
        Ok(Self{docs,vectors})
    }
    pub fn retrieve(&self,query:&str,tok:&BpeTokenizer,model:&VeyraNano,device:&Device)->Result<Vec<Document>,String>{
        if self.docs.is_empty(){return Ok(vec![]);}
        let q=encode(tok,model,device,query)?;
        let terms=words(query);
        let mut ranked:Vec<(f32,usize)>=self.docs.iter().zip(&self.vectors).enumerate().filter_map(|(i,(doc,vector))|{
            let lexical=words(&format!("{} {}",doc.title,doc.text));
            let match_ratio=terms.intersection(&lexical).count() as f32/terms.len().max(1) as f32;
            let dense=cosine(&q,vector);
            // Dense scores are heuristic; no claim that an untrained or weak
            // checkpoint provides reliable semantics. Require lexical overlap
            // or a high contextual score.
            if match_ratio==0.0&&dense<0.85{return None;}
            Some((0.6*dense+0.4*match_ratio,i))
        }).collect();
        ranked.sort_by(|a,b|b.0.total_cmp(&a.0));
        Ok(ranked.into_iter().take(3).map(|(_,i)|self.docs[i].clone()).collect())
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn import_research_keeps_citations_and_excludes_unapproved(){
        let root=std::env::temp_dir().join(format!("veyra-knowledge-{}",std::process::id()));
        let _=fs::remove_dir_all(&root);fs::create_dir_all(&root).unwrap();
        let src=root.join("source.jsonl");
        fs::write(&src,"{\"title\":\"Rust\",\"url\":\"https://example.org/rust\",\"text\":\"Rust is a language.\",\"approved\":true}\n{\"title\":\"No\",\"url\":\"https://example.org\",\"text\":\"Not reviewed\",\"approved\":false}\n").unwrap();
        assert_eq!(import(&root,&src).unwrap(),1);
        assert_eq!(import(&root,&src).unwrap(),0);
        let docs=load(&root.join("knowledge/documents.jsonl")).unwrap();
        assert_eq!(docs[0].url,"https://example.org/rust");
        let _=fs::remove_dir_all(root);
    }
}
