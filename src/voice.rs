//! Optional, offline Windows speech. No microphone access until /listen.
//! Text is passed over stdin, never interpolated into PowerShell code.
#[cfg(target_os="windows")]
use std::{io::Write,process::{Command,Stdio}};

#[cfg(target_os="windows")]
fn powershell(script:&str,input:Option<&str>)->Result<String,String>{
    let mut child=Command::new("powershell.exe")
        .args(["-NoLogo","-NoProfile","-NonInteractive","-Command",script])
        .stdin(if input.is_some(){Stdio::piped()}else{Stdio::null()})
        .stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|e|format!("Windows speech could not start: {e}"))?;
    if let Some(text)=input{
        let mut stdin=child.stdin.take().ok_or("Speech input pipe unavailable")?;
        stdin.write_all(text.as_bytes()).map_err(|e|e.to_string())?;
    }
    let out=child.wait_with_output().map_err(|e|e.to_string())?;
    if !out.status.success(){return Err(format!("Windows speech unavailable: {}",String::from_utf8_lossy(&out.stderr).trim()));}
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

#[cfg(target_os="windows")]
pub fn speak(text:&str)->Result<(),String>{
    if text.trim().is_empty(){return Ok(());}
    // Bound utterance duration and avoid reading arbitrarily long generated text.
    let safe:String=text.chars().take(2000).collect();
    powershell(r#"$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
try {$s.Speak([Console]::In.ReadToEnd())} finally {$s.Dispose()}"#,Some(&safe)).map(|_|())
}
#[cfg(not(target_os="windows"))]
pub fn speak(_text:&str)->Result<(),String>{Err("Offline SAPI speech is currently available on Windows only".into())}

#[cfg(target_os="windows")]
pub fn listen()->Result<String,String>{
    powershell(r#"$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$r=New-Object System.Speech.Recognition.SpeechRecognitionEngine
try {
 $r.SetInputToDefaultAudioDevice()
 $r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
 $r.InitialSilenceTimeout=[TimeSpan]::FromSeconds(8)
 $r.BabbleTimeout=[TimeSpan]::FromSeconds(8)
 $r.EndSilenceTimeout=[TimeSpan]::FromMilliseconds(700)
 $result=$r.Recognize([TimeSpan]::FromSeconds(12))
 if ($null -ne $result -and $result.Confidence -ge 0.4) {[Console]::WriteLine($result.Text)}
} finally {$r.Dispose()}"#,None)
}
#[cfg(not(target_os="windows"))]
pub fn listen()->Result<String,String>{Err("Offline SAPI recognition is currently available on Windows only".into())}
