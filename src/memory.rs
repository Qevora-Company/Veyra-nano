//! Local persistent notes with BM25-ranked retrieval. No network or external service required.
use std::{collections::{HashMap,HashSet},fs,io::{self,Write},path::Path};
fn terms(s:&str)->Vec<String>{s.split(|c:char|!c.is_alphanumeric()&&c!='_').filter(|x|x.chars().count()>1).map(|x|x.to_lowercase()).collect()}
pub fn remember(root:&Path,text:&str)->io::Result<()> {
 let clean=text.split_whitespace().collect::<Vec<_>>().join(" ");if clean.trim().is_empty(){return Err(io::Error::new(io::ErrorKind::InvalidInput,"Memory cannot be empty"));}
 let path=root.join("memory/notes.txt");if path.exists()&&fs::read_to_string(&path)?.lines().any(|x|x==clean){return Ok(());}
 let mut file=fs::OpenOptions::new().create(true).append(true).open(path)?;writeln!(file,"{clean}")
}
/// BM25 retrieval: ranks notes using term frequency, inverse document frequency and length normalization.
pub fn recall(root:&Path,query:&str)->io::Result<Vec<String>>{
 let path=root.join("memory/notes.txt");if !path.exists(){return Ok(vec![]);}
 let docs:Vec<String>=fs::read_to_string(path)?.lines().map(str::to_owned).collect();let q=terms(query);if q.is_empty(){return Ok(vec![]);}
 let tokenized:Vec<Vec<String>>=docs.iter().map(|d|terms(d)).collect();let n=docs.len() as f64;let avg=tokenized.iter().map(|d|d.len()).sum::<usize>() as f64/n.max(1.);
 let mut df:HashMap<String,usize>=HashMap::new();for doc in &tokenized{for t in doc.iter().collect::<HashSet<_>>(){*df.entry(t.clone()).or_default()+=1;}}
 let mut scored:Vec<(f64,usize)>=tokenized.iter().enumerate().filter_map(|(i,doc)|{
 let len=doc.len() as f64;let mut score=0.;for term in &q{let tf=doc.iter().filter(|t|*t==term).count() as f64;if tf==0.{continue;}let dfi=*df.get(term).unwrap_or(&0) as f64;let idf=((n-dfi+0.5)/(dfi+0.5)+1.).ln();score+=idf*(tf*2.2)/(tf+1.2*(0.25+0.75*len/avg.max(1.)));}if score>0.{Some((score,i))}else{None}
 }).collect();scored.sort_by(|a,b|b.0.total_cmp(&a.0));Ok(scored.into_iter().take(5).map(|(_,i)|docs[i].clone()).collect())
}

#[cfg(test)]mod tests{use super::*;#[test]fn ranks_relevant_memory_and_deduplicates(){let root=std::env::temp_dir().join("veyra-memory-bm25-test");let _=fs::remove_dir_all(&root);fs::create_dir_all(root.join("memory")).unwrap();remember(&root,"Rust transformer training uses AdamW optimizer").unwrap();remember(&root,"Alexandria has a Mediterranean coastline").unwrap();remember(&root,"Rust transformer training uses AdamW optimizer").unwrap();let found=recall(&root,"transformer AdamW").unwrap();assert_eq!(found.len(),1);assert!(found[0].contains("AdamW"));let _=fs::remove_dir_all(root);}}
