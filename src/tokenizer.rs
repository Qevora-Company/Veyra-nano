//! Deterministic byte-level BPE tokenizer. Train on the actual corpus before model training.
use std::{collections::HashMap,fs,io,path::Path};
#[derive(Clone,Debug)]
pub struct BpeTokenizer{pub merges:Vec<(Vec<u8>,Vec<u8>)>,pub vocab:HashMap<Vec<u8>,u32>}
impl BpeTokenizer{
 pub fn new()->Self{let mut vocab=HashMap::new();for i in 0..=255u32{vocab.insert(vec![i as u8],i);}Self{merges:vec![],vocab}}
 pub fn train(texts:&[String],merge_count:usize,min_pair_count:usize)->Self{
 let mut t=Self::new();let mut corpus:Vec<Vec<Vec<u8>>>=texts.iter().map(|s|s.as_bytes().iter().map(|b|vec![*b]).collect()).collect();
 for _ in 0..merge_count{let mut counts:HashMap<(Vec<u8>,Vec<u8>),usize>=HashMap::new();for seq in &corpus{for p in seq.windows(2){*counts.entry((p[0].clone(),p[1].clone())).or_default()+=1;}}
 let best=counts.into_iter().filter(|(_,n)|*n>=min_pair_count).max_by(|(pa,ca),(pb,cb)|ca.cmp(cb).then_with(||pb.cmp(pa)));let Some(((a,b),_))=best else{break};let mut merged=a.clone();merged.extend(&b);let id=t.vocab.len() as u32;t.vocab.entry(merged.clone()).or_insert(id);t.merges.push((a.clone(),b.clone()));
 for seq in &mut corpus{let mut out=Vec::new();let mut i=0;while i<seq.len(){if i+1<seq.len()&&seq[i]==a&&seq[i+1]==b{out.push(merged.clone());i+=2;}else{out.push(seq[i].clone());i+=1;}}*seq=out;}
 }t
 }
 pub fn encode(&self,text:&str)->Vec<u32>{let mut seq:Vec<Vec<u8>>=text.as_bytes().iter().map(|b|vec![*b]).collect();for (a,b) in &self.merges{let mut merged=a.clone();merged.extend(b);let mut out=Vec::new();let mut i=0;while i<seq.len(){if i+1<seq.len()&&seq[i]==*a&&seq[i+1]==*b{out.push(merged.clone());i+=2;}else{out.push(seq[i].clone());i+=1;}}seq=out;}seq.iter().map(|x|*self.vocab.get(x).expect("BPE token missing")).collect()}
 pub fn decode(&self,ids:&[u32])->Result<String,String>{let mut bytes=Vec::new();for id in ids{let token=self.vocab.iter().find(|(_,v)|**v==*id).map(|(k,_)|k).ok_or_else(||format!("unknown token {id}"))?;bytes.extend(token);}String::from_utf8(bytes).map_err(|e|e.to_string())}
 pub fn decode_generated(&self,ids:&[u32])->Result<String,String>{let mut bytes=Vec::new();for id in ids{let token=self.vocab.iter().find(|(_,v)|**v==*id).map(|(k,_)|k).ok_or_else(||format!("unknown token {id}"))?;bytes.extend(token);}Ok(String::from_utf8_lossy(&bytes).into_owned())}
 pub fn save(&self,path:&Path)->io::Result<()>{let mut out=b"VEYRBPE1".to_vec();out.extend((self.merges.len() as u32).to_le_bytes());for(a,b)in &self.merges{out.extend((a.len() as u16).to_le_bytes());out.extend(a);out.extend((b.len() as u16).to_le_bytes());out.extend(b);}fs::write(path,out)}
 pub fn load(path:&Path)->io::Result<Self>{let d=fs::read(path)?;if d.len()<12||&d[..8]!=b"VEYRBPE1"{return Err(io::Error::new(io::ErrorKind::InvalidData,"invalid BPE tokenizer"));}let mut t=Self::new();let mut p=12;let n=u32::from_le_bytes(d[8..12].try_into().unwrap()) as usize;for _ in 0..n{if p+2>d.len(){return Err(io::ErrorKind::UnexpectedEof.into());}let al=u16::from_le_bytes(d[p..p+2].try_into().unwrap())as usize;p+=2;if p+al+2>d.len(){return Err(io::ErrorKind::UnexpectedEof.into());}let a=d[p..p+al].to_vec();p+=al;let bl=u16::from_le_bytes(d[p..p+2].try_into().unwrap())as usize;p+=2;if p+bl>d.len(){return Err(io::ErrorKind::UnexpectedEof.into());}let b=d[p..p+bl].to_vec();p+=bl;let mut m=a.clone();m.extend(&b);if !t.vocab.contains_key(&a)||!t.vocab.contains_key(&b){return Err(io::Error::new(io::ErrorKind::InvalidData,"unknown merge operand"));}let id=t.vocab.len()as u32;t.vocab.entry(m).or_insert(id);t.merges.push((a,b));}if p!=d.len(){return Err(io::ErrorKind::InvalidData.into());}Ok(t)}
}
#[cfg(test)]mod tests{use super::*;#[test]fn unicode_roundtrip(){let texts=vec!["hello hello مرحبا".to_string(),"hello world".to_string()];let t=BpeTokenizer::train(&texts,40,2);let s="hello مرحبا 🌍";assert_eq!(t.decode(&t.encode(s)).unwrap(),s);}#[test]fn persists(){let t=BpeTokenizer::train(&["aaaa".into()],4,2);let p=std::env::temp_dir().join("veyra-bpe-test.bin");t.save(&p).unwrap();let u=BpeTokenizer::load(&p).unwrap();assert_eq!(u.encode("aaaa"),t.encode("aaaa"));let _=fs::remove_file(p);}}

#[cfg(test)] mod generation_tests { use super::*; #[test] fn incomplete_utf8_does_not_crash_generation(){let t=BpeTokenizer::new();assert!(t.decode(&[255]).is_err());assert_eq!(t.decode_generated(&[72,105,255]).unwrap(),"Hi�");assert!(t.decode_generated(&[999]).is_err());} }

#[cfg(test)] mod unseen_text_tests {
 use super::*;
 #[test] fn unseen_spelling_roundtrips() {
  let t=BpeTokenizer::train(&["hello world how are you".into(),"hello world how are you".into()],32,2);
  for s in ["helo wrld","hwo r u","whats ur nmae","你好 🌍","مرحبا","\u{0000}"] {
   let ids=t.encode(s);
   assert!(ids.iter().all(|id| (*id as usize)<t.vocab.len()));
   assert_eq!(t.decode(&ids).unwrap(),s);
  }
 }
 #[test] fn vocabulary_ids_are_dense() {
  let t=BpeTokenizer::train(&["abab ababa baba aba".repeat(20)],100,2);
  let mut ids:Vec<_>=t.vocab.values().copied().collect();
  ids.sort_unstable();
  assert_eq!(ids,(0..t.vocab.len() as u32).collect::<Vec<_>>());
 }
}

// Deterministically sample bounded chunks throughout a corpus instead of retaining
// all source documents and their byte-pair vectors in RAM.
pub fn sample_corpus(path: &Path, max_bytes: usize) -> io::Result<Vec<String>> {
    use std::{collections::BinaryHeap, io::BufRead};
    const CHUNK: usize = 4096;
    if !(CHUNK..=64*1024*1024).contains(&max_bytes) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "tokenizer sample budget must be 4096..67108864 bytes"));
    }
    let limit=max_bytes/CHUNK;
    let mut heap=BinaryHeap::<(u64,usize,String)>::new();
    let mut index=0usize;
    let mut chunk=String::with_capacity(CHUNK);
    let mut add_chunk=|text:String| {
        let key=text.bytes().fold(0xcbf29ce484222325u64,|h,b|(h^b as u64).wrapping_mul(0x100000001b3));
        if heap.len()<limit || heap.peek().is_some_and(|(top,_,_)| key<*top) {
            if heap.len()==limit { heap.pop(); }
            heap.push((key,index,text));
        }
        index+=1;
    };
    for line in io::BufReader::new(fs::File::open(path)?).lines() {
        let mut line=line?;
        line.push('\n');
        let mut start=0;
        while start<line.len() {
            let mut end=(start+CHUNK-chunk.len()).min(line.len());
            while !line.is_char_boundary(end) { end-=1; }
            if end==start {
                add_chunk(std::mem::replace(&mut chunk,String::with_capacity(CHUNK)));
                continue;
            }
            chunk.push_str(&line[start..end]);
            start=end;
            if chunk.len()==CHUNK {
                add_chunk(std::mem::replace(&mut chunk,String::with_capacity(CHUNK)));
            }
        }
    }
    if !chunk.is_empty() { add_chunk(chunk); }
    drop(add_chunk);
    let mut values=heap.into_vec();
    values.sort_unstable_by_key(|(_,index,_)|*index);
    let docs:Vec<_>=values.into_iter().map(|(_,_,text)|text).collect();
    if docs.is_empty() { return Err(io::Error::new(io::ErrorKind::InvalidData,"empty tokenizer training corpus")); }
    Ok(docs)
}

#[cfg(test)]
mod corpus_sampling_tests {
    use super::*;
    #[test]
    fn sample_budget_covers_short_lines_and_keeps_utf8() {
        let p=std::env::temp_dir().join(format!("veyra-sample-{}.txt",std::process::id()));
        fs::write(&p, "مرحبا hello world\n".repeat(700)).unwrap();
        let a=sample_corpus(&p,8192).unwrap();
        let b=sample_corpus(&p,8192).unwrap();
        assert_eq!(a,b);
        let bytes=a.iter().map(|s|s.len()).sum::<usize>();
        assert!(bytes>4000&&bytes<=8192);
        let _=fs::remove_file(p);
    }
}
