//! Read-only local tools. No shell execution or arbitrary filesystem access.
use serde_json::{Value,json};
use std::{path::Path,fs};

pub fn execute(root: &Path, request: &str) -> Result<Value,String> {
    if request.len()>4096 {return Err("tool request too large".into());}
    let call:Value=serde_json::from_str(request).map_err(|e|e.to_string())?;
    let name=call.get("tool").and_then(Value::as_str).ok_or("missing tool name")?;
    match name {
        "list_workspace" => {
            let dir=root.join("workspace");
            fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
            if fs::symlink_metadata(&dir).map_err(|e|e.to_string())?.file_type().is_symlink() {return Err("workspace symlink rejected".into());}
            let mut names=Vec::new();
            for entry in fs::read_dir(dir).map_err(|e|e.to_string())?.take(100) {
                let entry=entry.map_err(|e|e.to_string())?;
                if entry.file_type().map_err(|e|e.to_string())?.is_file() {
                    names.push(entry.file_name().to_string_lossy().into_owned());
                }
            }
            names.sort();
            Ok(json!({"files":names,"limit":100}))
        }
        "calculate" => {
            let a=call.get("a").and_then(Value::as_f64).ok_or("missing number a")?;
            let b=call.get("b").and_then(Value::as_f64).ok_or("missing number b")?;
            let result=match call.get("op").and_then(Value::as_str) {
                Some("+")=>a+b,Some("-")=>a-b,Some("*")=>a*b,
                Some("/") if b!=0.0=>a/b,
                _=>return Err("unsupported operation or division by zero".into())
            };
            if !result.is_finite(){return Err("non-finite result".into());}
            Ok(json!({"result":result}))
        }
        _=>Err("tool not allowed".into())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn calculator_and_rejection(){
        let root=Path::new(".");
        assert_eq!(execute(root,r#"{"tool":"calculate","a":2,"b":3,"op":"+"}"#).unwrap()["result"],json!(5.0));
        assert!(execute(root,r#"{"tool":"shell","command":"anything"}"#).is_err());
        assert!(execute(root,r#"{"tool":"calculate","a":2,"b":0,"op":"/"}"#).is_err());
    }
}
