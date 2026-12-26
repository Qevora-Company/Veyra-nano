//! User-mediated website teacher. No API requests, cookie access, scraping,
//! CAPTCHA handling or background browser interaction.
use serde::{Deserialize,Serialize};
use std::{collections::HashSet, fs::{self,File,OpenOptions}, io::{self,BufRead,BufReader,Write}, path::{Path,PathBuf}, process::Command};

#[derive(Clone, Copy)]
pub enum Provider { DeepSeek, Qwen }
impl Provider {
    pub fn parse(value:&str)->Result<Self,String>{
        match value.to_ascii_lowercase().as_str() {
            "deepseek"=>Ok(Self::DeepSeek), "qwen"=>Ok(Self::Qwen),
            _=>Err("Website teacher must be deepseek or qwen".into())
        }
    }
    fn url(self)->&'static str{match self{Self::DeepSeek=>"https://chat.deepseek.com/",Self::Qwen=>"https://chat.qwen.ai/"}}
    fn name(self)->&'static str{match self{Self::DeepSeek=>"deepseek",Self::Qwen=>"qwen"}}
}

#[derive(Deserialize)]
struct Prompt { prompt:String, #[serde(default="general")] category:String }
fn general()->String{"general".into()}
#[derive(Serialize,Deserialize)]
struct Example { prompt:String,answer:String,source:String,category:String,approved:bool,verification:String, website:String }

fn normalize(value:&str)->String{value.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()}
fn safe_text(s:&str,max:usize)->bool{
    !s.trim().is_empty() && s.len()<=max && !["<|user|>","<|assistant|>","<|end|>"].iter().any(|marker|s.contains(*marker))
}

/// Strictly verify only canonical integer expressions, not general factual answers.
fn arithmetic(prompt:&str)->Option<i64>{
    let text=prompt.trim();
    let body=text.get(..8)?;
    if !body.eq_ignore_ascii_case("What is "){return None;}
    let rest=text.get(8..)?.strip_suffix('?')?.trim();
    let bytes=rest.as_bytes();
    let mut i=0;
    if bytes.first()==Some(&b'-'){i=1;}
    let start=i;
    while i<bytes.len()&&bytes[i].is_ascii_digit(){i+=1;}
    if i==start||i-start>6{return None;}
    let a=rest.get(..i)?.parse::<i64>().ok()?;
    let tail=rest.get(i..)?.trim_start();
    let op=*tail.as_bytes().first()?;
    if !matches!(op,b'+'|b'-'|b'*'){return None;}
    let btext=tail.get(1..)?.trim();
    let digits=btext.strip_prefix('-').unwrap_or(btext);
    if digits.is_empty()||digits.len()>6||!digits.bytes().all(|b|b.is_ascii_digit()){return None;}
    let b=btext.parse::<i64>().ok()?;
    match op{b'+'=>a.checked_add(b),b'-'=>a.checked_sub(b),b'*'=>a.checked_mul(b),_=>None}
}

fn browser_executable(home:&Path)->Result<Option<PathBuf>,Box<dyn std::error::Error>>{
    if let Some(exe)=std::env::var_os("VEYRA_BROWSER_EXE"){return Ok(Some(PathBuf::from(exe).canonicalize()?));}
    let root=home.join("browser");
    let config=root.join("executable.txt");
    if !config.exists(){return Ok(None);}
    let text=fs::read_to_string(config)?;
    let relative=Path::new(text.trim());
    if relative.as_os_str().is_empty()||relative.is_absolute()||relative.components().any(|c|!matches!(c,std::path::Component::Normal(_))){return Err("Invalid portable browser executable locator".into());}
    let base=root.canonicalize()?;
    let exe=base.join(relative).canonicalize()?;
    if !exe.starts_with(&base)||!exe.is_file(){return Err("Portable browser executable is missing or outside browser directory".into());}
    Ok(Some(exe))
}
fn open_provider(provider:Provider,home:&Path)->Result<(),Box<dyn std::error::Error>>{
    if let Some(exe)=browser_executable(home)?{
        if !exe.is_file(){return Err("VEYRA_BROWSER_EXE must name an installed Chromium-compatible executable".into());}
        let profile=home.join("browser").join(provider.name());
        fs::create_dir_all(&profile)?;
        let mut profile_arg=std::ffi::OsString::from("--user-data-dir=");
        profile_arg.push(profile.canonicalize()?);
        Command::new(exe).arg(profile_arg).arg("--no-first-run").arg(provider.url()).spawn()?;
    }else{
        #[cfg(target_os="windows")]
        Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler",provider.url()]).spawn()?;
        #[cfg(target_os="macos")]
        Command::new("open").arg(provider.url()).spawn()?;
        #[cfg(all(not(target_os="windows"),not(target_os="macos")))]
        Command::new("xdg-open").arg(provider.url()).spawn()?;
    }
    Ok(())
}

fn load_prompts(path:&Path)->Result<Vec<Prompt>,Box<dyn std::error::Error>>{
    let mut prompts=Vec::new();
    let mut seen=HashSet::new();
    for line in BufReader::new(File::open(path)?).lines(){
        let line=line?;
        if line.trim().is_empty(){continue;}
        let row:Prompt=serde_json::from_str(&line)?;
        if !safe_text(&row.prompt,4000)||!safe_text(&row.category,128){return Err("Invalid teacher prompt or category".into());}
        if seen.insert(normalize(&row.prompt)){prompts.push(row);}
        if prompts.len()>100{return Err("Maximum 100 distinct prompts per website session".into());}
    }
    if prompts.is_empty(){return Err("No teacher prompts".into());}
    Ok(prompts)
}

fn saved_prompts(path:&Path)->Result<HashSet<String>,Box<dyn std::error::Error>>{
    let mut seen=HashSet::new();
    if path.exists(){
        for line in BufReader::new(File::open(path)?).lines(){
            let line=line?;
            if line.trim().is_empty(){continue;}
            let value:serde_json::Value=serde_json::from_str(&line)?;
            let prompt=value.get("prompt").and_then(|v|v.as_str()).ok_or("Invalid existing teacher export")?;
            seen.insert(normalize(prompt));
        }
    }
    Ok(seen)
}

// Explicit line terminator preserves paragraphs and code blocks.
fn read_block(input:&mut impl BufRead,limit:usize)->io::Result<Option<String>>{
    let mut answer=String::new();
    loop{
        let mut line=String::new();
        if input.read_line(&mut line)?==0{return Ok(None);}
        match line.trim_end_matches(['\r','\n']){
            "/done"=>return Ok(Some(answer.trim().to_owned())),
            "/quit"=>return Ok(None),
            "/skip"=>return Ok(Some(String::new())),
            _=>{}
        }
        if answer.len()+line.len()>limit{return Err(io::Error::new(io::ErrorKind::InvalidData,"Teacher answer exceeds input limit"));}
        answer.push_str(&line);
    }
}

fn read_answer(input:&mut impl BufRead)->io::Result<Option<String>>{read_block(input,8000)}

fn collect(provider:Provider, prompts:Vec<Prompt>,output:&Path,input:&mut impl BufRead,display:&mut impl Write,auto_math:bool)->Result<usize,Box<dyn std::error::Error>>{
    let mut seen=saved_prompts(output)?;
    if let Some(parent)=output.parent(){if !parent.as_os_str().is_empty(){fs::create_dir_all(parent)?;}}
    let mut out=OpenOptions::new().create(true).append(true).open(output)?;
    let mut count=0;
    for row in prompts{
        if seen.contains(&normalize(&row.prompt)){continue;}
        writeln!(display,"\nWebsite: {}\nCopy ONLY the following reviewed prompt into the website (no personal data):\n{}\nPaste the complete response below. Type /done on its own line, /skip, or /quit.",provider.url(),row.prompt)?;
        display.flush()?;
        let Some(answer)=read_answer(input)? else {break};
        if answer.is_empty(){continue;}
        if !safe_text(&answer,8000){writeln!(display,"Rejected invalid answer or reserved role marker.")?;continue;}
        let check=arithmetic(&row.prompt);
        let mathematically_valid=check.is_some_and(|value|answer==value.to_string());
        // For a recognized arithmetic question, incorrect exact answers are
        // quarantined rather than allowing a mistaken approval.
        let (approved,verification)=if auto_math&&mathematically_valid{(true,"exact-integer-v1")}
        else if check.is_some()&&!mathematically_valid {
            writeln!(display,"Not an exact verified arithmetic answer. Saved unapproved for review.")?;
            (false,"pending-review")
        }else{
            write!(display,"Have you independently verified accuracy and permission to train? Type APPROVE, otherwise Enter: ")?;
            display.flush()?;
            let mut reply=String::new();
            if input.read_line(&mut reply)?==0{break;}
            (reply.trim()=="APPROVE","human-reviewed")
        };
        let item=Example{prompt:row.prompt.clone(),answer,source:format!("website:{}",provider.name()),
            category:row.category,approved,verification:if approved{verification.into()}else{"pending-review".into()},website:provider.url().into()};
        serde_json::to_writer(&mut out,&item)?;
        writeln!(out)?;
        out.flush()?;
        out.sync_data()?;
        seen.insert(normalize(&row.prompt));
        count+=1;
        writeln!(display,"Saved {} example.",if approved{"approved"}else{"unapproved"})?;
    }
    Ok(count)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BatchAnswer { id:usize, answer:String }

fn parse_batch(text:&str,size:usize)->Result<Vec<BatchAnswer>,Box<dyn std::error::Error>>{
    let text=text.trim();
    let json=if let Some(rest)=text.strip_prefix("```json"){
        rest.trim().strip_suffix("```").ok_or("Incomplete JSON code fence")?.trim()
    }else if let Some(rest)=text.strip_prefix("```"){
        rest.trim().strip_suffix("```").ok_or("Incomplete JSON code fence")?.trim()
    }else{text};
    let mut answers:Vec<BatchAnswer>=serde_json::from_str(json)?;
    if answers.len()!=size{return Err("Batch must contain one answer per requested ID".into());}
    answers.sort_by_key(|a|a.id);
    for (index,row) in answers.iter().enumerate(){
        if row.id!=index+1||!safe_text(&row.answer,8000){return Err("Invalid or duplicate batch answer ID or answer".into());}
    }
    Ok(answers)
}

fn collect_batch(provider:Provider,prompts:Vec<Prompt>,output:&Path,input:&mut impl BufRead,display:&mut impl Write,auto_math:bool)->Result<usize,Box<dyn std::error::Error>>{
    let seen=saved_prompts(output)?;
    let remaining:Vec<_>=prompts.into_iter().filter(|row|!seen.contains(&normalize(&row.prompt))).collect();
    if let Some(parent)=output.parent(){if !parent.as_os_str().is_empty(){fs::create_dir_all(parent)?;}}
    let mut out=OpenOptions::new().create(true).append(true).open(output)?;
    let mut count=0;
    for rows in remaining.chunks(12){
        let request:Vec<_>=rows.iter().enumerate().map(|(i,p)|serde_json::json!({"id":i+1,"question":p.prompt})).collect();
        writeln!(display,"\nWebsite: {}\nCopy this entire request manually to the website:",provider.url())?;
        writeln!(display,"Answer every question independently, naturally and accurately. For arithmetic questions requiring an exact integer return just that integer as a string. Return ONLY a JSON array of objects with integer id and string answer; do not add fields. Questions:")?;
        writeln!(display,"{}\nPaste the JSON response. Type /done on its own line, /skip, or /quit.",serde_json::to_string(&request)?)?;
        display.flush()?;
        let Some(raw)=read_block(input,120_000)? else {break};
        if raw.is_empty(){continue;}
        let answers=match parse_batch(&raw,rows.len()){
            Ok(answers)=>answers,
            Err(e)=>{writeln!(display,"Batch rejected: {}. Rerun this command to retry unsaved questions.",crate::terminal::clean(&e.to_string()))?;continue;}
        };
        let mut deterministic=HashSet::new();
        let mut reviewable=HashSet::new();
        for (row,answer) in rows.iter().zip(answers.iter()){
            writeln!(display,"\n[{}] {}\n{}",answer.id,crate::terminal::clean(&row.prompt),crate::terminal::clean(&answer.answer))?;
            match arithmetic(&row.prompt){
                Some(value) if answer.answer.trim()!=value.to_string()=>{writeln!(display,"Incorrect exact arithmetic: blocked.")?;},
                Some(_) if auto_math=>{deterministic.insert(answer.id);writeln!(display,"Verified exact arithmetic.")?;},
                _=>{reviewable.insert(answer.id);writeln!(display,"Independent review required.")?;}
            }
        }
        write!(display,"Type APPROVE followed by reviewed IDs (e.g. APPROVE 1 3), or Enter to approve none: ")?;
        display.flush()?;
        let mut reply=String::new();
        if input.read_line(&mut reply)?==0{break;}
        let mut words=reply.split_whitespace();
        let mut human=HashSet::new();
        if words.next()==Some("APPROVE"){
            for word in words{
                let id=word.parse::<usize>().map_err(|_|"Invalid reviewed ID; no batch examples saved")?;
                if !reviewable.contains(&id){return Err("Only reviewable IDs may be approved; no batch examples saved".into());}
                human.insert(id);
            }
        }
        for (row,answer) in rows.iter().zip(answers){
            let (approved,verification)=if deterministic.contains(&answer.id){(true,"exact-integer-v1")}
                else if human.contains(&answer.id){(true,"human-reviewed")}else{(false,"pending-review")};
            let example=Example{prompt:row.prompt.clone(),answer:answer.answer,source:format!("website:{}",provider.name()),
                category:row.category.clone(),approved,verification:verification.into(),website:provider.url().into()};
            // Rejected or unreviewed answers are not marked as consumed:
            // a later session may fetch a corrected answer for that question.
            if approved{
                serde_json::to_writer(&mut out,&example)?;
                writeln!(out)?;
                count+=1;
            }
        }
        out.flush()?;
        out.sync_data()?;
        writeln!(display,"Saved approved examples; cumulative session total: {count}.")?;
    }
    Ok(count)
}

pub fn run(home:&Path,args:Vec<String>)->Result<(),Box<dyn std::error::Error>>{
    if args.len()<3{return Err("Usage: teacher-web deepseek|qwen prompts.jsonl output.jsonl --allow-provider-training [--batch] [--auto-verify-arithmetic] [--no-open]".into());}
    let provider=Provider::parse(&args[0])?;
    let input=Path::new(&args[1]);
    let output=Path::new(&args[2]);
    let flags=&args[3..];
    if flags.iter().any(|f|!matches!(f.as_str(),"--allow-provider-training"|"--auto-verify-arithmetic"|"--no-open"|"--batch")){return Err("Unknown teacher-web option".into());}
    if !flags.iter().any(|v|v=="--allow-provider-training"){return Err("Confirm your provider permits use of website outputs for training; pass --allow-provider-training only if permitted".into());}
    let canonical=input.canonicalize()?;
    if output.exists()&&output.canonicalize()?==canonical{return Err("Input and output must differ".into());}
    let prompts=load_prompts(input)?;
    if !flags.iter().any(|v|v=="--no-open"){
        if let Err(error)=open_provider(provider,home){eprintln!("Browser could not open: {error}. Open {} manually.",provider.url());}
    }
    let auto_math=flags.iter().any(|v|v=="--auto-verify-arithmetic");
    let count=if flags.iter().any(|v|v=="--batch"){
        collect_batch(provider,prompts,output,&mut io::stdin().lock(),&mut io::stdout().lock(),auto_math)?
    }else{
        collect(provider,prompts,output,&mut io::stdin().lock(),&mut io::stdout().lock(),auto_math)?
    };
    println!("Saved {count} website responses to {}. Only approved examples enter training.",output.display());
    Ok(())
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn exact_math_only(){
        assert_eq!(arithmetic("What is -7 * 6?"),Some(-42));
        assert_eq!(arithmetic("What is 12-5?"),Some(7));
        assert_eq!(arithmetic("What is 3 + -5?"),Some(-2));
        assert_eq!(arithmetic("What is 20 / 4?"),None);
        assert_eq!(arithmetic("What is 10000000 + 1?"),None);
    }
    #[test]fn batch_ids_and_human_review(){
        assert!(parse_batch(r#"[{"id":1,"answer":"A"},{"id":1,"answer":"B"}]"#,2).is_err());
        assert!(parse_batch(r#"[{"id":1,"answer":"<|user|>"}]"#,1).is_err());
        let root=std::env::temp_dir().join(format!("veyra-web-batch-{}",std::process::id()));
        let _=fs::remove_dir_all(&root);
        let out=root.join("teacher.jsonl");
        let prompts=vec![Prompt{prompt:"What is 2 + 3?".into(),category:general()},
                         Prompt{prompt:"Explain rainfall.".into(),category:general()},
                         Prompt{prompt:"What is 5 + 4?".into(),category:general()}];
        let mut input=io::Cursor::new(concat!(
            r#"[{"id":3,"answer":"8"},{"id":2,"answer":"Water falls from clouds."},{"id":1,"answer":"5"}]"#,
            "\n/done\nAPPROVE 2\n").as_bytes());
        assert_eq!(collect_batch(Provider::DeepSeek,prompts,&out,&mut input,&mut Vec::new(),true).unwrap(),2);
        let rows:Vec<Example>=fs::read_to_string(&out).unwrap().lines().map(|l|serde_json::from_str(l).unwrap()).collect();
        assert_eq!(rows[0].verification,"exact-integer-v1");
        assert_eq!(rows[1].verification,"human-reviewed");
        assert!(rows.iter().all(|r|r.approved));
        let _=fs::remove_dir_all(root);
    }
    #[test]fn website_export_resume_and_approval(){
        let root=std::env::temp_dir().join(format!("veyra-web-teacher-{}",std::process::id()));
        let _=fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let out=root.join("teacher.jsonl");
        let rows=||vec![Prompt{prompt:"What is 2 + 3?".into(),category:general()},
                         Prompt{prompt:"Explain rain.".into(),category:general()},
                         Prompt{prompt:"What is 5 + 4?".into(),category:general()}];
        let mut input=io::Cursor::new(b"5\n/done\nWater falls.\n/done\n\n8\n/done\n");
        let count=collect(Provider::Qwen,rows(),&out,&mut input,&mut Vec::new(),true).unwrap();
        assert_eq!(count,3);
        let rows_out:Vec<Example>=fs::read_to_string(&out).unwrap().lines().map(|l|serde_json::from_str(l).unwrap()).collect();
        assert!(rows_out[0].approved);
        assert!(!rows_out[1].approved&&!rows_out[2].approved);
        assert_eq!(rows_out[0].source,"website:qwen");
        assert_eq!(collect(Provider::Qwen,rows(),&out,&mut io::Cursor::new(b""),&mut Vec::new(),true).unwrap(),0);
        let _=fs::remove_dir_all(root);
    }
}
