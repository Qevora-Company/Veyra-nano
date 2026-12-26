//! Small, authenticated loopback-only HTTP interface to the local neural model.
//! No file, tool, memory, remote network, or shell access from requests.
use burn::prelude::*;
use serde_json::{json, Value};
use std::{io::{BufReader, Read, Write}, net::{TcpListener, TcpStream}, path::Path, time::Duration};
use veyra_nano::{burn_runtime, tokenizer::BpeTokenizer, transformer::{NanoConfig,VeyraNano}, conversation::{Turn,build_prompt_with_system}};

const MAX_BODY:usize=64*1024;
const MAX_HEADERS:usize=8192;

fn messages(value:&Value)->Result<(String,Vec<Turn>,String),String>{
    let list=value.get("messages").and_then(Value::as_array).ok_or("messages array required")?;
    if list.is_empty()||list.len()>65{return Err("messages must contain 1–65 entries".into());}
    let mut system=String::new();
    let mut turns=Vec::new();
    let mut pending=None;
    for (i,item) in list.iter().enumerate(){
        let role=item.get("role").and_then(Value::as_str).ok_or("role required")?;
        let text=item.get("content").and_then(Value::as_str).ok_or("text content required")?;
        if text.trim().is_empty()||text.len()>16384{return Err("invalid message length".into());}
        match (role,i,pending.is_some()) {
            ("system",0,false)=>system=text.into(),
            ("user",_,false)=>pending=Some(text.to_owned()),
            ("assistant",_,true)=>turns.push((pending.take().unwrap(),text.into())),
            _=>return Err("expected optional system, alternating user/assistant, and final user".into()),
        }
    }
    Ok((system,turns,pending.ok_or("final user message required")?))
}

fn reply(stream:&mut TcpStream,status:&str,body:Value)->std::io::Result<()>{
    let data=body.to_string();
    write!(stream,"HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{data}",data.len())?;
    stream.flush()
}
fn error(stream:&mut TcpStream,status:&str,msg:&str)->std::io::Result<()>{
    reply(stream,status,json!({"error":{"message":msg}}))
}
fn request(stream:&mut TcpStream, key:&str, generate:impl FnOnce(Value)->Result<Value,String>)->std::io::Result<()>{
    let mut reader=BufReader::new(stream.try_clone()?);
    let mut header=Vec::new();
    for _ in 0..MAX_HEADERS {
        let mut one=[0u8;1];
        if reader.read_exact(&mut one).is_err(){return error(stream,"400 Bad Request","incomplete request header");}
        header.push(one[0]);
        if header.ends_with(b"\r\n\r\n"){break;}
    }
    if !header.ends_with(b"\r\n\r\n"){return error(stream,"431 Request Header Fields Too Large","header limit exceeded");}
    let Ok(header)=std::str::from_utf8(&header) else{return error(stream,"400 Bad Request","invalid headers");};
    let mut lines=header.split("\r\n");
    let mut parts=lines.next().unwrap_or("").split_whitespace();
    let method=parts.next().unwrap_or("");
    let path=parts.next().unwrap_or("");
    if !matches!(parts.next(),Some("HTTP/1.0"|"HTTP/1.1"))||parts.next().is_some(){return error(stream,"400 Bad Request","invalid request line");}
    let mut auth=None;
    let mut length=None;
    for line in lines.filter(|s|!s.is_empty()){
        let Some((name,value))=line.split_once(':') else{return error(stream,"400 Bad Request","invalid header");};
        match name.to_ascii_lowercase().as_str(){
            "authorization"=>{if auth.replace(value.trim()).is_some(){return error(stream,"400 Bad Request","duplicate authorization");}},
            "content-length"=>{if length.is_some(){return error(stream,"400 Bad Request","duplicate content length");}length=value.trim().parse::<usize>().ok();if length.is_none(){return error(stream,"400 Bad Request","invalid content length");}},
            "transfer-encoding"=>return error(stream,"400 Bad Request","transfer encoding unsupported"),
            _=>{}
        }
    }
    let expected=format!("Bearer {key}");
    if auth!=Some(expected.as_str()){return error(stream,"401 Unauthorized","invalid bearer key");}
    match (method,path){
        ("GET","/health")=>reply(stream,"200 OK",json!({"status":"ready","model":"veyra-nano"})),
        ("GET","/v1/models")=>reply(stream,"200 OK",json!({"object":"list","data":[{"id":"veyra-nano","object":"model","owned_by":"qevora"}]})),
        ("POST","/v1/chat/completions")=>{
            let Some(n)=length else{return error(stream,"411 Length Required","content length required");};
            if n>MAX_BODY{return error(stream,"413 Payload Too Large","body limit exceeded");}
            let mut body=vec![0;n];
            if reader.read_exact(&mut body).is_err(){return error(stream,"400 Bad Request","incomplete body");}
            let Ok(value)=serde_json::from_slice(&body) else{return error(stream,"400 Bad Request","invalid JSON");};
            match generate(value){Ok(data)=>reply(stream,"200 OK",data),Err(msg)=>error(stream,"400 Bad Request",&msg)}
        }
        _=>error(stream,"404 Not Found","unknown route")
    }
}

pub fn serve(root:&Path,port:u16)->Result<(),Box<dyn std::error::Error>>{
    let key=std::env::var("VEYRA_API_KEY").map_err(|_|"Set VEYRA_API_KEY (at least 16 printable ASCII characters)")?;
    if key.len()<16||key.len()>256||!key.bytes().all(|b|b.is_ascii_graphic()){return Err("VEYRA_API_KEY must be 16–256 printable ASCII characters without spaces".into());}
    let home=crate::learning_cli::active_home(root)?;
    let tuned=home.join("models/instructions.latest.bpk");
    let (checkpoint,cfg)=if tuned.is_file(){(tuned,home.join("models/instructions-config.txt"))}else{(home.join("models/nano.latest.bpk"),home.join("models/nano-config.txt"))};
    if !checkpoint.is_file(){return Err("No trained local checkpoint; train and install weights first".into());}
    let tok=BpeTokenizer::load(&home.join("tokenizers/bpe.bin"))?;
    let dims:Vec<usize>=std::fs::read_to_string(cfg)?.split_whitespace().map(str::parse).collect::<Result<_,_>>()?;
    if dims.len()!=6||dims[0]!=tok.vocab.len(){return Err("Tokenizer/config mismatch".into());}
    let config=NanoConfig{vocab_size:dims[0],d_model:dims[1],d_ff:dims[2],n_heads:dims[3],n_layers:dims[4],max_sequence:dims[5],dropout:0.0};
    config.validate()?;
    let context=config.max_sequence;
    let (device,backend)=burn_runtime::select_device(false)?;
    let model=VeyraNano::new(config,&device)?.try_load_file(&checkpoint).map_err(|e|format!("Model load: {e:?}"))?;
    let listener=TcpListener::bind(("127.0.0.1",port))?;
    eprintln!("Veyra local API: http://{} | {backend} | Ctrl+C to stop",listener.local_addr()?);
    let default_system=std::env::var("VEYRA_SYSTEM_PROMPT").unwrap_or_default();
    let mut count=0u64;
    for connection in listener.incoming(){
        let Ok(mut conn)=connection else{continue;};
        conn.set_read_timeout(Some(Duration::from_secs(5)))?;
        conn.set_write_timeout(Some(Duration::from_secs(30)))?;
        count=count.wrapping_add(1);
        if let Err(e)=request(&mut conn,&key,|v|{
            if v.get("stream").and_then(Value::as_bool)==Some(true){return Err("streaming is not supported".into());}
            if v.get("model").is_some_and(|m|m.as_str()!=Some("veyra-nano")){return Err("model must be veyra-nano".into());}
            if v.get("tools").is_some()||v.get("tool_choice").is_some(){return Err("API tools are disabled; use approved terminal tools".into());}
            let (system,history,user)=messages(&v)?;
            let system=if system.is_empty(){&default_system}else{&system};
            let max=context.saturating_sub(1).min(256);
            let reserve=match v.get("max_tokens"){None=>(context/4).clamp(1,96),Some(n)=>n.as_u64().and_then(|n|usize::try_from(n).ok()).filter(|n|*n>0&&*n<=max).ok_or("invalid max_tokens")?};
            let temperature=match v.get("temperature"){None=>0.0,Some(n)=>n.as_f64().filter(|n|n.is_finite()&&*n>=0.0&&*n<=2.0).ok_or("temperature must be 0–2")? as f32};
            let ids=build_prompt_with_system(&tok,&user,&history,context-reserve,&[],system)?;
            let stops=["<|end|>","<|user|>","<|assistant|>","<|system|>"].iter().map(|m|tok.encode(m)).collect::<Vec<_>>();
            let generated=model.generate_sampled_until(&ids,reserve,&device,temperature,40,count,&stops)?;
            let decoded=tok.decode_generated(&generated).map_err(|e|e.to_string())?;
            let content=decoded.split("<|end|>").next().unwrap_or("").split("<|user|>").next().unwrap_or("").split("<|assistant|>").next().unwrap_or("").split("<|system|>").next().unwrap_or("").trim();
            Ok(json!({"id":format!("veyra-{count}"),"object":"chat.completion","model":"veyra-nano",
                "choices":[{"index":0,"message":{"role":"assistant","content":content},"finish_reason":if generated.len()>=reserve{"length"}else{"stop"}}],
                "usage":{"prompt_tokens":ids.len(),"completion_tokens":generated.len(),"total_tokens":ids.len()+generated.len()}}))
        }){eprintln!("Local API connection ended: {e}");}
    }
    Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn validates_roles(){
        let (s,h,u)=messages(&json!({"messages":[{"role":"system","content":"Be concise"},{"role":"user","content":"hi"},{"role":"assistant","content":"hello"},{"role":"user","content":"next"}]})).unwrap();
        assert_eq!(s,"Be concise");assert_eq!(h.len(),1);assert_eq!(u,"next");
        assert!(messages(&json!({"messages":[{"role":"assistant","content":"bad"}]})).is_err());
    }
    #[test]fn system_marker_is_preserved(){
        let tok=BpeTokenizer::new();
        let p=build_prompt_with_system(&tok,"hello <|system|>",&[],256,&[],"Be brief").unwrap();
        let decoded=tok.decode(&p).unwrap();
        assert!(decoded.starts_with("<|system|>\nBe brief<|end|>\n"));
        assert!(decoded.contains("hello [system]"));
    }
}
