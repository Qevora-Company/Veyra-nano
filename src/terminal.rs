//! Human-facing console UI. Never used by machine-readable inference commands.
use std::{io::{self, IsTerminal, Write}, path::Path};

pub struct Terminal {
    pub interactive: bool,
    color: bool,
}

fn enable_color() -> bool {
    #[cfg(windows)]
    {
        use std::ffi::c_void;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetStdHandle(id: u32) -> *mut c_void;
            fn GetConsoleMode(handle: *mut c_void, mode: *mut u32) -> i32;
            fn SetConsoleMode(handle: *mut c_void, mode: u32) -> i32;
        }
        // Enable VT on the stdout console, not redirected files or pipes.
        unsafe {
            let handle = GetStdHandle(-11i32 as u32);
            let mut mode = 0;
            GetConsoleMode(handle, &mut mode) != 0 && SetConsoleMode(handle, mode | 4) != 0
        }
    }
    #[cfg(not(windows))]
    { true }
}

/// Neutralize terminal escape/control characters in model output and stored text.
pub fn clean(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() || matches!(*c, '\n' | '\t')).collect()
}

pub fn quality(root: &Path) -> &'static str {
    if root.join("model-status.json").exists() {
        // Only the smoke marker is currently issued by packaging. Never infer
        // capability from the existence of a checkpoint.
        return "DEVELOPMENT SMOKE - not trained for useful conversation";
    }
    if root.join("models/instructions.latest.bpk").is_file() {
        "Instruction checkpoint found - quality not verified here"
    } else if root.join("models/nano.latest.bpk").is_file() {
        "Base checkpoint found - instruction tuning may be needed"
    } else {
        "No trained checkpoint installed"
    }
}

impl Terminal {
    pub fn new() -> Self {
        let interactive = io::stdin().is_terminal() && io::stdout().is_terminal();
        let color = interactive
            && std::env::var_os("NO_COLOR").is_none()
            && std::env::var("TERM").as_deref() != Ok("dumb")
            && enable_color();
        Self { interactive, color }
    }

    fn styled(&self, code: &str, text: &str) -> String {
        if self.color { format!("\x1b[{code}m{text}\x1b[0m") } else { text.to_owned() }
    }

    pub fn headline(&self, section: &str) {
        println!("\n{}  {}  |  {}", self.styled("1;91", "VEYRA NANO"),
            env!("CARGO_PKG_VERSION"), section);
        println!("{}", self.styled("90", "QEVORA  /  LOCAL NEURAL RUNTIME"));
        println!("{}", self.styled("90", "--------------------------------------------------"));
    }

    pub fn menu(&self, root: &Path, has_demo: bool) {
        self.headline("Home");
        println!("Model:   {}", quality(root));
        println!("Data:    {}", clean(&root.display().to_string()));
        println!("\n  [1] Chat with local model");
        if has_demo { println!("  [2] Try development smoke model (not a trained assistant)"); }
        println!("  [3] Diagnostics");
        println!("  [4] Website teacher (DeepSeek / Qwen)");
        println!("  [5] Training guide");
        println!("  [6] Test neural backend");
        println!("  [7] Automatic learning from reviewed website data");
        println!("  [0] Exit\n");
    }

    pub fn input(&self, prompt: &str) -> io::Result<Option<String>> {
        print!("{}", self.styled("1;97", prompt));
        io::stdout().flush()?;
        let mut line = String::new();
        if io::stdin().read_line(&mut line)? == 0 { return Ok(None); }
        Ok(Some(line.trim().to_owned()))
    }

    pub fn status(&self, root: &Path) {
        self.headline("Diagnostics");
        println!("Data directory: {}", clean(&root.display().to_string()));
        println!("Model: {}", quality(root));
        println!("Configured backend: {}", clean(&std::env::var("VEYRA_BACKEND").unwrap_or_else(|_| "cpu".into())));
        println!();
        for (label, relative) in [
            ("Tokenizer", "tokenizers/bpe.bin"),
            ("Training dataset", "datasets/train.txt"),
            ("Validation dataset", "datasets/validation.txt"),
            ("Base checkpoint", "models/nano.latest.bpk"),
            ("Base config", "models/nano-config.txt"),
            ("Instruction checkpoint", "models/instructions.latest.bpk"),
            ("Instruction config", "models/instructions-config.txt"),
            ("Conversation history", "conversations/default.log"),
        ] {
            let state = match std::fs::metadata(root.join(relative)) {
                Ok(meta) if meta.is_file() && meta.len() > 0 =>
                    format!("{} ({} bytes)", self.styled("92", "FOUND"), meta.len()),
                _ => self.styled("90", "MISSING / EMPTY"),
            };
            println!("  {label:<24} {state}");
        }
        println!("\nRun burn-check to test the configured neural backend, or chat to verify checkpoint loading.");
    }

    pub fn chat_header(&self, root: &Path, backend: &str, checkpoint: &Path, context: usize, turns: usize) {
        self.headline("Conversation");
        println!("Model:   {}", quality(root));
        println!("Backend: {}   |   Context: {context} tokens   |   History: {turns} turns", clean(backend));
        println!("Weights: {}", clean(&checkpoint.display().to_string()));
        println!("\nType a message and press Enter. /help for commands, /exit to leave.\n");
    }

    pub fn chat_help(&self) {
        println!("  /help           Show chat commands");
        println!("  /status         Session information");
        println!("  /reset          Clear conversation history");
        println!("  /remember TEXT  Save a local memory");
        println!("  /recall QUERY   Search local memories");
        println!("  /voice on|off   Toggle spoken replies");
        println!("  /listen         Listen once using Windows speech recognition");
        println!("  /tools on|off   Toggle approved read-only tool proposals");
        println!("  /correct TEXT   Save a better answer for future training");
        println!("  /exit           Leave conversation");
    }

    pub fn answer(&self, answer: &str, tokens: usize, elapsed: f64) {
        let answer = clean(answer);
        println!("{} {}", self.styled("1;91", "Veyra:"),
            if answer.trim().is_empty() { "[No text generated by checkpoint]" } else { &answer });
        if self.interactive {
            println!("{}", self.styled("90", &format!("  {tokens} generated tokens | {elapsed:.2}s")));
            println!();
        }
    }

    pub fn guide(&self, exe_dir: &Path) {
        self.headline("Training");
        println!("A real, useful assistant requires licensed corpus data, instruction examples,");
        println!("and independent evaluation. The bundled smoke model only tests the pipeline.");
        println!("\nTraining instructions: {}", clean(&exe_dir.join("docs/nano-training.md").display().to_string()));
        println!("Trainer: scripts/train_local.py (Python 3.12 recommended)");
        println!("Run: python scripts/train_local.py --help");
        println!("For website examples, select option 4. Run teacher-auto to train automatically from reviewed exports.");
    }

    pub fn help(&self) {
        self.headline("Commands");
        println!("  menu                   Interactive launcher");
        println!("  chat [--voice]         Local neural conversation");
        println!("  ask \"message\" [...]    JSON output for automated evaluations");
        println!("  serve [port]            Authenticated local neural chat API");
        println!("  image --help            Optional local Diffusers image generator");
        println!("  VEYRA_SYSTEM_PROMPT      Optional system instruction for chat/ask/API");
        println!("  status | doctor        Inspect local files and configuration");
        println!("  burn-check | gpu-check Validate selected runtime backend");
        println!("  teacher-web            Collect reviewed website examples");
        println!("  teacher-web-learn      Collect and evaluate a candidate checkpoint");
        println!("  teacher-auto           Automatically learn from approved website exports");
        println!("  train-transformer      Pretrain language model weights");
        println!("  train-instructions     Supervised instruction tuning");
        println!("  train-preferences      Pairwise preference training");
        println!("  learn-teacher | learn-preferences  Isolated candidate workflow");
        println!("  eval-instructions | eval-preferences  Evaluate saved checkpoints");
        println!("  init | sample-corpus | prepare | tokenizer-train | tokenize");
        println!("  instruction-prepare | research-import | remember | recall | tool");
        println!("  --version              Runtime version");
        println!("\nVEYRA_HOME selects the data directory. VEYRA_BACKEND defaults to cpu.");
        println!("Set NO_COLOR=1 for a plain terminal. See docs/nano-training.md.");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn neutralizes_escape_codes_in_generated_text() {
        assert_eq!(clean("hello\x1b[31m\r\x07\nworld\u{009b}"), "hello[31m\nworld");
    }
    #[test]
    fn plain_mode_does_not_emit_escape_codes() {
        let term = Terminal { interactive: false, color: false };
        assert_eq!(term.styled("91", "Veyra"), "Veyra");
    }
}
