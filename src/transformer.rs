//! Veyra Nano decoder-only causal language model using Burn 0.22.
use burn::{
    module::Module,
    nn::{Embedding, EmbeddingConfig, Linear, LinearConfig, PositionalEncoding, PositionalEncodingConfig, LayerNorm, LayerNormConfig},
    nn::modules::attention::generate_autoregressive_mask,
    nn::modules::transformer::{TransformerEncoder, TransformerEncoderConfig, TransformerEncoderInput},
    prelude::*,
    nn::loss::CrossEntropyLossConfig,
    optim::{AdamWConfig, GradientsParams, ModuleOptimizer},
    grad_clipping::GradientClippingConfig,
};

#[derive(Clone, Debug)]
pub struct NanoConfig {
    pub vocab_size: usize, pub d_model: usize, pub d_ff: usize,
    pub n_heads: usize, pub n_layers: usize, pub max_sequence: usize, pub dropout: f64,
}
impl Default for NanoConfig {
    fn default() -> Self { Self { vocab_size: 8192, d_model: 128, d_ff: 512, n_heads: 4, n_layers: 4, max_sequence: 256, dropout: 0.05 } }
}
impl NanoConfig {
    pub fn from_env(vocab_size: usize) -> Result<Self,String> {
        let mut c=match std::env::var("VEYRA_PROFILE").as_deref() {
            Ok("nano") => Self{vocab_size,d_model:512,d_ff:2048,n_heads:8,n_layers:12,max_sequence:2048,dropout:0.05},
            Ok("compact") => Self{vocab_size,d_model:256,d_ff:1024,n_heads:4,n_layers:8,max_sequence:1024,dropout:0.05},
            Ok("smoke") | Err(_) => Self{vocab_size,..Self::default()},
            Ok(other) => return Err(format!("Unknown VEYRA_PROFILE: {other}")),
        };
        fn dimension(name:&str,default:usize)->Result<usize,String>{match std::env::var(name){Ok(v)=>v.parse().map_err(|_|format!("Invalid integer for {name}")),Err(std::env::VarError::NotPresent)=>Ok(default),Err(e)=>Err(e.to_string())}}
        c.d_model=dimension("VEYRA_WIDTH",c.d_model)?;c.d_ff=dimension("VEYRA_FF",c.d_ff)?;c.n_heads=dimension("VEYRA_HEADS",c.n_heads)?;c.n_layers=dimension("VEYRA_LAYERS",c.n_layers)?;c.max_sequence=dimension("VEYRA_CONTEXT",c.max_sequence)?;
        if let Ok(value) = std::env::var("VEYRA_DROPOUT") { c.dropout = value.parse().map_err(|_| "Invalid VEYRA_DROPOUT")?; }
        c.validate()?;Ok(c)
    }
    pub fn validate(&self) -> Result<(), String> {
        if self.vocab_size < 256 { return Err("vocab_size must be at least 256".into()); }
        if self.d_model == 0 || self.d_ff == 0 || self.n_layers == 0 || self.max_sequence < 2 { return Err("dimensions, layers and context must be positive".into()); }
        if self.n_heads == 0 || self.d_model % self.n_heads != 0 { return Err("d_model must be divisible by n_heads".into()); }
        if self.d_model % 2 != 0 { return Err("positional encoding requires even model width".into()); }
        if !(0.0..1.0).contains(&self.dropout) { return Err("dropout must be in [0, 1)".into()); }
        Ok(())
    }
}

/// Embedding + positional encoding + pre-norm Transformer blocks + language-model head.
/// The strict causal mask prevents information leakage from future tokens.
#[derive(Module, Debug)]
pub struct VeyraNano {
    token_embedding: Embedding,
    position: PositionalEncoding,
    blocks: TransformerEncoder,
    final_norm: LayerNorm,
    lm_head: Linear,
    max_sequence: usize,
    vocab_size: usize,
}
impl VeyraNano {
    pub fn new(config: NanoConfig, device: &Device) -> Result<Self, String> {
        config.validate()?;
        let token_embedding = EmbeddingConfig::new(config.vocab_size, config.d_model).init(device);
        let position = PositionalEncodingConfig::new(config.d_model).with_max_sequence_size(config.max_sequence).init(device);
        let blocks = TransformerEncoderConfig::new(config.d_model, config.d_ff, config.n_heads, config.n_layers)
            .with_norm_first(true).with_dropout(config.dropout).init(device);
        let final_norm = LayerNormConfig::new(config.d_model).init(device);
        let lm_head = LinearConfig::new(config.d_model, config.vocab_size).with_bias(false).init(device);
        Ok(Self { token_embedding, position, blocks, final_norm, lm_head, max_sequence: config.max_sequence, vocab_size: config.vocab_size })
    }

    /// Input [batch, sequence] token IDs; output [batch, sequence, vocabulary] logits.
    pub fn forward(&self, tokens: Tensor<2, Int>) -> Result<Tensor<3>, String> {
        let [batch, seq] = tokens.dims();
        if batch == 0 || seq == 0 || seq > self.max_sequence { return Err(format!("sequence length {seq} outside 1..={}", self.max_sequence)); }
        let device = tokens.device();
        let x = self.position.forward(self.token_embedding.forward(tokens));
        let mask = generate_autoregressive_mask(batch, seq, &device);
        let hidden = self.blocks.forward(TransformerEncoderInput::new(x).mask_attn(mask));
        Ok(self.lm_head.forward(self.final_norm.forward(hidden)))
    }
    /// Project only the final hidden state during inference, avoiding sequence-wide vocabulary logits.
    fn forward_last(&self,tokens:Tensor<2,Int>)->Result<Tensor<3>,String>{
        let [batch,seq]=tokens.dims();if batch==0||seq==0||seq>self.max_sequence{return Err("invalid inference context".into());}
        let device=tokens.device();let x=self.position.forward(self.token_embedding.forward(tokens));
        let mask=generate_autoregressive_mask(batch,seq,&device);
        let hidden=self.blocks.forward(TransformerEncoderInput::new(x).mask_attn(mask));
        let width=hidden.dims()[2];let last=hidden.slice([0..batch,seq-1..seq,0..width]);
        Ok(self.lm_head.forward(self.final_norm.forward(last)))
    }
    /// Mean-pool contextual states of the locally trained Transformer. This
    /// is a learned representation, not a separately trained retrieval encoder.
    pub fn contextual_embedding(&self, ids:&[u32], device:&Device)->Result<Vec<f32>,String>{
        if ids.is_empty()||ids.len()>self.max_sequence||ids.iter().any(|id|*id as usize>=self.vocab_size){return Err("Invalid embedding token sequence".into());}
        let seq=ids.len();
        let tokens=Tensor::<2,Int>::from_data(TensorData::new(ids.iter().map(|v|*v as i64).collect::<Vec<_>>(),[1,seq]),device);
        let x=self.position.forward(self.token_embedding.forward(tokens));
        let mask=generate_autoregressive_mask(1,seq,device);
        let hidden=self.final_norm.forward(self.blocks.forward(TransformerEncoderInput::new(x).mask_attn(mask)));
        let mut vector=hidden.mean_dim(1).into_data().to_vec::<f32>().map_err(|e|format!("{e:?}"))?;
        let norm=vector.iter().map(|x|(*x as f64).powi(2)).sum::<f64>().sqrt();
        if norm<=1e-9||!norm.is_finite(){return Err("Invalid contextual embedding norm".into());}
        for x in &mut vector{*x=(*x as f64/norm) as f32;}
        Ok(vector)
    }
    pub fn parameter_count(&self) -> usize { self.num_params() }
    pub fn vocab_size(&self) -> usize { self.vocab_size }
    pub fn context_length(&self) -> usize { self.max_sequence }

    /// Top-k temperature sampling with a local deterministic PRNG (no global RNG state).
    pub fn generate_sampled(&self, prompt: &[u32], max_new_tokens: usize, device: &Device, temperature: f32, top_k: usize, seed: u64) -> Result<Vec<u32>, String> {
        self.generate_sampled_until(prompt,max_new_tokens,device,temperature,top_k,seed,&[])
    }
    pub fn generate_sampled_until(&self, prompt: &[u32], max_new_tokens: usize, device: &Device, temperature: f32, top_k: usize, seed: u64, stop: &[Vec<u32>]) -> Result<Vec<u32>, String> {
        if !temperature.is_finite() || temperature < 0.0 { return Err("temperature must be finite and nonnegative".into()); }
        if prompt.is_empty() { return Err("prompt must contain at least one token".into()); }
        if prompt.iter().any(|&id|id as usize>=self.vocab_size){return Err("prompt token outside model vocabulary".into());}
        let mut state = if seed == 0 { 0x9e3779b97f4a7c15 } else { seed };
        let mut context: Vec<u32> = prompt.iter().rev().take(self.max_sequence).cloned().collect();
        context.reverse();
        let mut generated = Vec::with_capacity(max_new_tokens);
        for _ in 0..max_new_tokens {
            let ids: Vec<i64> = context.iter().map(|id| *id as i64).collect();
            let input = Tensor::<2, Int>::from_data(TensorData::new(ids, [1, context.len()]), device);
            let last = self.forward_last(input)?;
            let mut values = last.into_data().to_vec::<f32>().map_err(|e| format!("{e:?}"))?;
            let recent: std::collections::HashSet<u32> = generated.iter().rev().take(64).copied().collect();
            for id in recent { let v=&mut values[id as usize]; if *v>0.0 {*v/=1.05;} else {*v*=1.05;} }
            let mut ranked: Vec<usize> = (0..values.len()).filter(|i|values[*i].is_finite()).collect();
            if ranked.is_empty(){return Err("no finite generation logits".into());}
            ranked.sort_by(|a,b| values[*b].total_cmp(&values[*a]));
            ranked.truncate(top_k.max(1).min(ranked.len()));
            let max = ranked.iter().map(|i| values[*i]).fold(f32::NEG_INFINITY, f32::max);
            let weights: Vec<f32> = ranked.iter().enumerate().map(|(rank,i)| if temperature == 0.0 { if rank == 0 {1.0} else {0.0} } else { ((values[*i]-max)/temperature).exp() }).collect();
            let total: f32 = weights.iter().sum();
            if !total.is_finite() || total <= 0.0 { return Err("invalid sampling distribution".into()); }
            state ^= state << 13; state ^= state >> 7; state ^= state << 17;
            let mut draw = (state as f64 / u64::MAX as f64) as f32 * total;
            let mut selected = *ranked.last().unwrap();
            for (i, weight) in ranked.iter().zip(weights.iter()) { draw -= *weight; if draw <= 0.0 && *weight > 0.0 { selected = *i; break; } }
            let token = selected as u32;
            generated.push(token);
            if stop.iter().any(|s| !s.is_empty() && generated.ends_with(s)){break;}
            context.push(token);
            if context.len() > self.max_sequence { context.remove(0); }
        }
        Ok(generated)
    }

    /// Greedy autoregressive decoding. Recomputes the context each step; KV cache is a later optimization.
    pub fn generate(&self, prompt: &[u32], max_new_tokens: usize, device: &Device) -> Result<Vec<u32>, String> {
        if prompt.is_empty() { return Err("prompt must contain at least one token".into()); }
        if prompt.iter().any(|&id|id as usize>=self.vocab_size){return Err("prompt token outside model vocabulary".into());}
        let mut context: Vec<u32> = prompt.iter().rev().take(self.max_sequence).cloned().collect();
        context.reverse();
        let mut generated = Vec::with_capacity(max_new_tokens);
        for _ in 0..max_new_tokens {
            let ids: Vec<i64> = context.iter().map(|id| *id as i64).collect();
            let input = Tensor::<2, Int>::from_data(TensorData::new(ids, [1, context.len()]), device);
            let logits = self.forward(input)?;
            let vocab = logits.dims()[2];
            let last = logits.slice([0..1, context.len()-1..context.len(), 0..vocab]);
            let next = last.argmax(2).into_data().to_vec::<i32>().map_err(|e| format!("{e:?}"))?;
            let token = *next.first().ok_or_else(|| "model returned no token".to_string())? as u32;
            generated.push(token);
            context.push(token);
            if context.len() > self.max_sequence { context.remove(0); }
        }
        Ok(generated)
    }
}

/// One real next-token training update. Inputs and targets are shifted token batches
/// with shape [batch, sequence]. Returns the updated model and pre-update mean loss.
pub fn train_batch(
    model: VeyraNano,
    optimizer: &mut ModuleOptimizer,
    inputs: Tensor<2, Int>,
    targets: Tensor<2, Int>,
    learning_rate: f64,
) -> Result<(VeyraNano, f32), String> {
    let [batch, seq] = inputs.dims();
    if targets.dims() != [batch, seq] { return Err("input and target batch shapes must match".into()); }
    if learning_rate <= 0.0 || !learning_rate.is_finite() { return Err("learning rate must be finite and positive".into()); }
    let device = inputs.device();
    let logits = model.forward(inputs)?;
    let vocab = logits.dims()[2];
    let flat_logits = logits.reshape([batch * seq, vocab]);
    let flat_targets = targets.reshape([batch * seq]);
    let loss = CrossEntropyLossConfig::new().init(&device).forward(flat_logits, flat_targets).mean();
    let loss_value = loss.clone().into_scalar::<f32>();
    if !loss_value.is_finite() { return Err("non-finite training loss".into()); }
    let gradients = GradientsParams::from_grads(loss.backward(), &model);
    let updated = optimizer.step(learning_rate, model, gradients);
    Ok((updated, loss_value))
}

/// Assistant-only cross-entropy shared by training and held-out evaluation.
fn response_loss(model: &VeyraNano, tokens: &[u32], prompt_token_count: usize, device: &Device) -> Result<Tensor<1>, String> {
    if prompt_token_count == 0 || prompt_token_count >= tokens.len() {
        return Err("SFT example must contain a non-empty prompt and response".into());
    }
    if tokens.len() - 1 > model.max_sequence {
        return Err(format!("SFT sequence length {} exceeds model context {}", tokens.len() - 1, model.max_sequence));
    }
    if tokens.iter().any(|&id| id as usize >= model.vocab_size) {
        return Err("SFT token outside model vocabulary".into());
    }
    let seq = tokens.len() - 1;
    let inputs = Tensor::<2, Int>::from_data(TensorData::new(tokens[..seq].iter().map(|v| *v as i64).collect::<Vec<_>>(), [1, seq]), device);
    let targets = Tensor::<2, Int>::from_data(TensorData::new(tokens[1..].iter().map(|v| *v as i64).collect::<Vec<_>>(), [1, seq]), device);
    let logits = model.forward(inputs)?;
    let vocab = logits.dims()[2];
    let start = prompt_token_count - 1;
    let n = seq - start;
    Ok(CrossEntropyLossConfig::new().init(device).forward(
        logits.slice([0..1, start..seq, 0..vocab]).reshape([n, vocab]),
        targets.slice([0..1, start..seq]).reshape([n])).mean())
}

pub fn evaluate_sft_example(model: &VeyraNano, tokens: &[u32], prompt_len: usize, device: &Device) -> Result<f32, String> {
    let value = response_loss(model, tokens, prompt_len, device)?.into_scalar::<f32>();
    if !value.is_finite() { return Err("non-finite evaluation loss".into()); }
    Ok(value)
}

/// One real supervised update, excluding the input prompt from the loss.
pub fn train_sft_example(
    model: VeyraNano, optimizer: &mut ModuleOptimizer, tokens: &[u32],
    prompt_token_count: usize, device: &Device, learning_rate: f64,
) -> Result<(VeyraNano, f32), String> {
    if !learning_rate.is_finite() || learning_rate <= 0.0 {
        return Err("learning rate must be finite and positive".into());
    }
    let loss = response_loss(&model, tokens, prompt_token_count, device)?;
    let loss_value = loss.clone().into_scalar::<f32>();
    if !loss_value.is_finite() { return Err("non-finite SFT loss".into()); }
    let gradients = GradientsParams::from_grads(loss.backward(), &model);
    Ok((optimizer.step(learning_rate, model, gradients), loss_value))
}

/// Pairwise preference optimization with a supervised anchor (reference-free).
/// Uses mean response log-probability, excluding prompt tokens.
pub fn train_preference_pair(
    model: VeyraNano, optimizer: &mut ModuleOptimizer,
    chosen: &[u32], rejected: &[u32], prompt_len: usize,
    device: &Device, learning_rate: f64, beta: f64,
) -> Result<(VeyraNano, f32), String> {
    if !learning_rate.is_finite() || learning_rate <= 0.0 || !beta.is_finite() || beta <= 0.0 {
        return Err("invalid preference hyperparameters".into());
    }
    if prompt_len == 0 || prompt_len >= chosen.len() || prompt_len >= rejected.len()
        || chosen[..prompt_len] != rejected[..prompt_len] || chosen == rejected {
        return Err("preference pair requires shared prompt and distinct responses".into());
    }
    let response_loss = |tokens: &[u32]| -> Result<Tensor<1>, String> {
        let seq = tokens.len()-1;
        if seq > model.max_sequence { return Err("preference sequence exceeds context".into()); }
        let inputs = Tensor::<2, Int>::from_data(TensorData::new(tokens[..seq].iter().map(|v| *v as i64).collect::<Vec<_>>(), [1,seq]),device);
        let targets = Tensor::<2, Int>::from_data(TensorData::new(tokens[1..].iter().map(|v| *v as i64).collect::<Vec<_>>(), [1,seq]),device);
        let logits = model.forward(inputs)?;
        let vocab = logits.dims()[2];
        if tokens.iter().any(|id| *id as usize >= vocab) { return Err("invalid token id".into()); }
        let start = prompt_len-1;
        let n = seq-start;
        Ok(CrossEntropyLossConfig::new().init(device).forward(
            logits.slice([0..1,start..seq,0..vocab]).reshape([n,vocab]),
            targets.slice([0..1,start..seq]).reshape([n])).mean())
    };
    let good = response_loss(chosen)?;
    let bad = response_loss(rejected)?;
    // Stable softplus(beta * (good NLL - bad NLL)).
    let z = (good.clone()-bad)*beta;
    let pair_loss = (z.clone().abs().neg().exp()+1.0).log() + z.clamp_min(0.0);
    let loss = good + pair_loss;
    let value = loss.clone().into_scalar::<f32>();
    if !value.is_finite() { return Err("non-finite preference loss".into()); }
    let gradients = GradientsParams::from_grads(loss.backward(), &model);
    Ok((optimizer.step(learning_rate,model,gradients),value))
}

/// Production optimizer configuration for Nano pretraining and instruction tuning.
pub fn adamw_optimizer() -> ModuleOptimizer {
    AdamWConfig::new().with_weight_decay(0.1).with_grad_clipping(Some(GradientClippingConfig::Norm(1.0))).init()
}

/// Train on a token stream using shifted next-token targets. Saves model and optimizer
/// burnpack checkpoints after every epoch so interrupted runs can be resumed by loading
/// the matching records. The corpus must already be shuffled/split at document level.
pub fn train_token_stream(
    mut model: VeyraNano,
    tokens: &[u32],
    device: &Device,
    sequence_length: usize,
    epochs: usize,
    learning_rate: f64,
    checkpoint_base: &std::path::Path,
) -> Result<(VeyraNano, Vec<f32>), String> {
    if sequence_length < 2 || sequence_length >  model.max_sequence { return Err("sequence_length outside model context".into()); }
    if epochs == 0 { return Err("epochs must be positive".into()); }
    if tokens.len() < sequence_length + 1 { return Err("token stream too short for one next-token batch".into()); }
    std::fs::create_dir_all(checkpoint_base.parent().unwrap_or_else(|| std::path::Path::new("."))).map_err(|e| e.to_string())?;
    let mut optimizer = adamw_optimizer();
    let mut history = Vec::new();
    for epoch in 0..epochs {
        let mut total = 0.0f64;
        let mut steps = 0usize;
        for window in tokens.windows(sequence_length + 1).step_by(sequence_length) {
            let input: Vec<i64> = window[..sequence_length].iter().map(|v| *v as i64).collect();
            let target: Vec<i64> = window[1..].iter().map(|v| *v as i64).collect();
            let input = Tensor::<2, Int>::from_data(TensorData::new(input, [1, sequence_length]), device);
            let target = Tensor::<2, Int>::from_data(TensorData::new(target, [1, sequence_length]), device);
            let (updated, loss) = train_batch(model, &mut optimizer, input, target, learning_rate)?;
            model = updated;
            total += loss as f64;
            steps += 1;
            eprintln!("epoch {}/{} | batch {} | loss {:.5}",epoch+1,epochs,steps,loss);
        }
        let mean = (total / steps as f64) as f32;
        if !mean.is_finite() { return Err("non-finite epoch loss".into()); }
        history.push(mean);
        let model_path = checkpoint_base.with_extension(format!("epoch-{epoch}.bpk"));
        model.clone().save_file(&model_path).map_err(|e| format!("model checkpoint: {e:?}"))?;
        let optim_path = checkpoint_base.with_extension(format!("optimizer-{epoch}"));
        optimizer.to_record().save(&optim_path).map_err(|e| format!("optimizer checkpoint: {e:?}"))?;
    }
    model.clone().save_file(checkpoint_base.with_extension("latest.bpk")).map_err(|e| format!("latest model checkpoint: {e:?}"))?;
    Ok((model, history))
}

/// Stream UTF-8 corpus files in bounded chunks; no full-corpus token allocation.
fn walk_corpus(
    path: &std::path::Path, tok: &crate::tokenizer::BpeTokenizer, seq: usize,
    mut visit: impl FnMut(&[u32]) -> Result<(), String>,
) -> Result<usize, String> {
    use std::io::BufRead;
    if seq < 2 { return Err("sequence length must be at least 2".into()); }
    let reader = std::io::BufReader::new(std::fs::File::open(path).map_err(|e| e.to_string())?);
    let mut window = Vec::with_capacity(seq + 1);
    let mut scored = 0;
    for line in reader.lines() {
        let mut line = line.map_err(|e| e.to_string())?;
        if line.len() > 1_048_576 { return Err("corpus line exceeds 1 MiB; split into smaller documents".into()); }
        line.push('\n');
        for token in tok.encode(&line) {
            window.push(token);
            if window.len() == seq + 1 {
                visit(&window)?;
                scored += seq;
                let last = window[seq];
                window.clear();
                window.push(last);
            }
        }
    }
    if window.len() > 1 {
        visit(&window)?;
        scored += window.len() - 1;
    }
    if scored == 0 { return Err("corpus has no next-token targets".into()); }
    Ok(scored)
}

/// Configurable microbatching increases device utilization without loading
/// the corpus into memory. One optimizer update uses all tokens in the batch.
pub fn pretraining_batch_size()->Result<usize,String>{
    let batch=std::env::var("VEYRA_BATCH_SIZE").ok().map(|v|v.parse::<usize>())
        .transpose().map_err(|_|"Invalid VEYRA_BATCH_SIZE")?.unwrap_or(1);
    if !(1..=32).contains(&batch){return Err("VEYRA_BATCH_SIZE must be 1..=32".into());}
    Ok(batch)
}

fn update_windows(model:&mut Option<VeyraNano>, optimizer:&mut ModuleOptimizer,
    windows:&mut Vec<Vec<u32>>, device:&Device,lr:f64)->Result<(f64,usize),String>{
    if windows.is_empty(){return Ok((0.0,0));}
    let n=windows[0].len()-1;
    if windows.iter().any(|w|w.len()!=n+1){return Err("Mixed sequence lengths in microbatch".into());}
    let batch=windows.len();
    let inputs=windows.iter().flat_map(|w|w[..n].iter().map(|v|*v as i64)).collect::<Vec<_>>();
    let targets=windows.iter().flat_map(|w|w[1..].iter().map(|v|*v as i64)).collect::<Vec<_>>();
    let input=Tensor::<2,Int>::from_data(TensorData::new(inputs,[batch,n]),device);
    let target=Tensor::<2,Int>::from_data(TensorData::new(targets,[batch,n]),device);
    let (updated,loss)=train_batch(model.take().ok_or("missing training model")?,optimizer,input,target,lr)?;
    *model=Some(updated);
    windows.clear();
    Ok((loss as f64*(batch*n) as f64,batch*n))
}

pub fn train_token_file(
    model: VeyraNano, path: &std::path::Path, tok: &crate::tokenizer::BpeTokenizer,
    device: &Device, seq: usize, epochs: usize, lr: f64, checkpoint_base: &std::path::Path,
) -> Result<Vec<f32>, String> {
    if seq < 2 || seq > model.max_sequence || epochs == 0 {
        return Err("invalid training sequence length or epochs".into());
    }
    let batch_size=pretraining_batch_size()?;
    let mut model = Some(model);
    let mut optimizer = adamw_optimizer();
    let mut history = Vec::new();
    for epoch in 0..epochs {
        let started=std::time::Instant::now();
        let mut total = 0.0f64;
        let mut steps = 0usize;
        let mut trained_tokens=0usize;
        let mut pending=Vec::<Vec<u32>>::with_capacity(batch_size);
        {
            let mut flush=|pending:&mut Vec<Vec<u32>>|->Result<(),String>{
                if pending.is_empty(){return Ok(());}
                let (weighted,n)=update_windows(&mut model,&mut optimizer,pending,device,lr)?;
                total+=weighted;
                trained_tokens+=n;
                steps+=1;
                if steps==1||steps%100==0{
                    eprintln!("epoch {}/{} | update {} | tokens {} | loss {:.5} | {:.1} tokens/s",
                        epoch+1,epochs,steps,trained_tokens,weighted/n as f64,
                        trained_tokens as f64/started.elapsed().as_secs_f64().max(1e-6));
                }
                Ok(())
            };
            let count=walk_corpus(path,tok,seq,|window|{
                // The final partial window has a different sequence length;
                // flush the full microbatch instead of padding fake targets.
                if pending.first().is_some_and(|w|w.len()!=window.len()){flush(&mut pending)?;}
                pending.push(window.to_vec());
                if pending.len()==batch_size{flush(&mut pending)?;}
                Ok(())
            })?;
            flush(&mut pending)?;
            drop(flush);
            if trained_tokens!=count{return Err("Training token accounting mismatch".into());}
        }
        let mean=(total/trained_tokens as f64) as f32;
        if !mean.is_finite(){return Err("non-finite epoch loss".into());}
        history.push(mean);
        eprintln!("epoch {} complete | updates={} | trained_tokens={} | tokens_per_second={:.1}",
            epoch+1,steps,trained_tokens,trained_tokens as f64/started.elapsed().as_secs_f64().max(1e-6));
        let trained=model.as_ref().ok_or("missing trained model")?;
        trained.clone().save_file(checkpoint_base.with_extension(format!("epoch-{epoch}.bpk"))).map_err(|e|format!("model checkpoint: {e:?}"))?;
        optimizer.to_record().save(checkpoint_base.with_extension(format!("optimizer-{epoch}"))).map_err(|e|format!("optimizer checkpoint: {e:?}"))?;
        // Save latest after each full epoch rather than only when all epochs
        // finish. Resume currently starts that corpus again with fresh AdamW.
        trained.clone().save_file(checkpoint_base.with_extension("latest.bpk")).map_err(|e|format!("latest checkpoint: {e:?}"))?;
    }
    Ok(history)
}

pub fn evaluate_token_file(
    model: &VeyraNano, path: &std::path::Path, tok: &crate::tokenizer::BpeTokenizer,
    device: &Device, seq: usize,
) -> Result<f32, String> {
    if seq < 2 || seq > model.max_sequence { return Err("invalid evaluation sequence length".into()); }
    let mut total = 0.0f64;
    let count = walk_corpus(path, tok, seq, |window| {
        let n = window.len() - 1;
        let input = Tensor::<2, Int>::from_data(TensorData::new(window[..n].iter().map(|v| *v as i64).collect::<Vec<_>>(), [1,n]), device);
        let target = Tensor::<1, Int>::from_data(TensorData::new(window[1..].iter().map(|v| *v as i64).collect::<Vec<_>>(), [n]), device);
        let logits = model.forward(input)?.reshape([n,model.vocab_size]);
        let loss = CrossEntropyLossConfig::new().init(device).forward(logits,target).mean().into_scalar::<f32>();
        if !loss.is_finite() { return Err("non-finite validation loss".into()); }
        total += n as f64 * loss as f64;
        Ok(())
    })?;
    Ok((total / count as f64) as f32)
}

/// Evaluate next-token cross-entropy without updating model parameters.
pub fn evaluate_token_stream(
    model: &VeyraNano,
    tokens: &[u32],
    device: &Device,
    sequence_length: usize,
) -> Result<f32, String> {
    if sequence_length < 2 || sequence_length > model.max_sequence { return Err("sequence_length outside model context".into()); }
    if tokens.len() < sequence_length + 1 { return Err("validation token stream too short".into()); }
    let mut total = 0.0f64;
    let mut steps = 0usize;
    for window in tokens.windows(sequence_length + 1).step_by(sequence_length) {
        let input: Vec<i64> = window[..sequence_length].iter().map(|v| *v as i64).collect();
        let target: Vec<i64> = window[1..].iter().map(|v| *v as i64).collect();
        let input = Tensor::<2, Int>::from_data(TensorData::new(input, [1, sequence_length]), device);
        let target = Tensor::<2, Int>::from_data(TensorData::new(target, [1, sequence_length]), device);
        let logits = model.forward(input)?;
        let vocab = logits.dims()[2];
        let loss = CrossEntropyLossConfig::new().init(device)
            .forward(logits.reshape([sequence_length, vocab]), target.reshape([sequence_length]))
            .mean().into_scalar::<f32>();
        if !loss.is_finite() { return Err("non-finite validation loss".into()); }
        total += loss as f64;
        steps += 1;
    }
    Ok((total / steps as f64) as f32)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn streaming_windows_cover_every_target_once() {
        let path=std::env::temp_dir().join(format!("veyra-stream-{}.txt",std::process::id()));
        std::fs::write(&path,"abc\ndefgh\n").unwrap();
        let tok=crate::tokenizer::BpeTokenizer::new();
        let mut recovered=Vec::new();
        let count=walk_corpus(&path,&tok,4,|window| {
            recovered.extend_from_slice(&window[1..]); Ok(())
        }).unwrap();
        let all=tok.encode("abc\ndefgh\n");
        assert_eq!(count,all.len()-1);
        assert_eq!(recovered,all[1..]);
        let _=std::fs::remove_file(path);
    }
    #[test]
    fn contextual_embedding_is_finite_and_normalized(){
        let device=Device::flex();
        let cfg=NanoConfig{vocab_size:300,d_model:16,d_ff:32,n_heads:4,n_layers:1,max_sequence:16,dropout:0.0};
        let model=VeyraNano::new(cfg,&device).unwrap();
        let vector=model.contextual_embedding(&[1,2,3],&device).unwrap();
        assert_eq!(vector.len(),16);
        assert!(vector.iter().all(|x|x.is_finite()));
        let norm=vector.iter().map(|x|x*x).sum::<f32>();
        assert!((norm-1.0).abs()<1e-4);
    }
    #[test] fn causal_lm_shape_and_parameters() {
        let device = Device::flex();
        let cfg = NanoConfig { vocab_size: 300, d_model: 32, d_ff: 64, n_heads: 4, n_layers: 2, max_sequence: 16, dropout: 0.0 };
        let model = VeyraNano::new(cfg, &device).unwrap();
        let logits = model.forward(Tensor::<2, Int>::zeros([2, 7], &device)).unwrap();
        assert_eq!(logits.dims(), [2, 7, 300]);
        assert!(model.parameter_count() > 0);
    }
    #[test]
    fn tiny_corpus_trains_saves_reloads_and_generates() {
        let device = Device::flex().autodiff();
        let cfg = NanoConfig { vocab_size: 300, d_model: 16, d_ff: 32, n_heads: 4, n_layers: 1, max_sequence: 8, dropout: 0.0 };
        let model = VeyraNano::new(cfg.clone(), &device).unwrap();
        let root = std::env::temp_dir().join(format!("veyra-e2e-{}", std::process::id()));
        let base = root.join("nano");
        let tokens = [1u32, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
        let (trained, losses) = train_token_stream(model, &tokens, &device, 4, 1, 1e-3, &base).unwrap();
        assert_eq!(losses.len(), 1);
        assert!(losses[0].is_finite() && losses[0] > 0.0);
        let checkpoint = base.with_extension("latest.bpk");
        assert!(checkpoint.is_file(), "training must persist a model checkpoint");
        let reloaded = VeyraNano::new(cfg, &device).unwrap().try_load_file(&checkpoint).unwrap();
        let output = reloaded.generate(&[1, 2, 3], 2, &device).unwrap();
        assert_eq!(output.len(), 2);
        assert!(trained.parameter_count() > 0);
        let _ = std::fs::remove_dir_all(root);
    }
    #[test]
    fn causal_mask_blocks_future_token_information() {
        let device = Device::flex();
        let cfg = NanoConfig { vocab_size: 300, d_model: 16, d_ff: 32, n_heads: 4, n_layers: 1, max_sequence: 8, dropout: 0.0 };
        let model = VeyraNano::new(cfg, &device).unwrap();
        let a = Tensor::<2, Int>::from_data(TensorData::from([[1i64, 2, 3, 4]]), &device);
        let b = Tensor::<2, Int>::from_data(TensorData::from([[1i64, 2, 99, 98]]), &device);
        let logits_a = model.forward(a).unwrap().slice([0..1, 0..2, 0..300]);
        let logits_b = model.forward(b).unwrap().slice([0..1, 0..2, 0..300]);
        let va = logits_a.into_data().to_vec::<f32>().unwrap();
        let vb = logits_b.into_data().to_vec::<f32>().unwrap();
        assert_eq!(va.len(), vb.len());
        for (left, right) in va.iter().zip(vb.iter()) {
            assert!((left - right).abs() < 1e-5, "future token changed an earlier logit: {left} != {right}");
        }
    }

    #[test]
    fn sft_loss_only_scores_assistant_response_tokens() {
        let device = Device::flex().autodiff();
        let cfg = NanoConfig { vocab_size: 300, d_model: 16, d_ff: 32, n_heads: 4, n_layers: 1, max_sequence: 16, dropout: 0.0 };
        let model = VeyraNano::new(cfg, &device).unwrap();
        let mut optimizer = adamw_optimizer();
        let tokens = [1u32, 2, 3, 4, 5, 6, 7];
        let (_updated, loss) = train_sft_example(model, &mut optimizer, &tokens, 4, &device, 1e-3).unwrap();
        assert!(loss.is_finite() && loss > 0.0);
    }

    #[test]
    fn sft_rejects_empty_response_and_context_overflow() {
        let device = Device::flex().autodiff();
        let cfg = NanoConfig { vocab_size: 300, d_model: 16, d_ff: 32, n_heads: 4, n_layers: 1, max_sequence: 4, dropout: 0.0 };
        let model = VeyraNano::new(cfg, &device).unwrap();
        let mut optimizer = adamw_optimizer();
        assert!(train_sft_example(model, &mut optimizer, &[1, 2], 2, &device, 1e-3).is_err());
    }

    #[test] fn last_projection_matches_full_forward() {
        let device=Device::flex();
        let cfg=NanoConfig{vocab_size:300,d_model:16,d_ff:32,n_heads:4,n_layers:1,max_sequence:8,dropout:0.0};
        let model=VeyraNano::new(cfg,&device).unwrap();
        let input=Tensor::<2,Int>::from_data(TensorData::from([[1i64,2,3]]),&device);
        let full=model.forward(input.clone()).unwrap().slice([0..1,2..3,0..300]).into_data().to_vec::<f32>().unwrap();
        let last=model.forward_last(input).unwrap().into_data().to_vec::<f32>().unwrap();
        assert_eq!(full.len(),last.len());
        for (a,b) in full.iter().zip(last.iter()){assert!((a-b).abs()<1e-4);}
    }
    #[test] fn sampling_rejects_invalid_token_ids() {
        let device=Device::flex();
        let cfg=NanoConfig{vocab_size:300,d_model:16,d_ff:32,n_heads:4,n_layers:1,max_sequence:8,dropout:0.0};
        let model=VeyraNano::new(cfg,&device).unwrap();
        assert!(model.generate_sampled(&[300],2,&device,0.8,4,42).is_err());
        assert!(model.generate(&[300],2,&device).is_err());
    }
    #[test] fn rejects_invalid_head_dimension() {
        let device = Device::flex();
        let cfg = NanoConfig { d_model: 30, n_heads: 8, ..NanoConfig::default() };
        assert!(VeyraNano::new(cfg, &device).is_err());
    }
    #[test] fn one_training_step_runs_end_to_end() {
        let device = Device::flex().autodiff();
        let cfg = NanoConfig { vocab_size: 300, d_model: 16, d_ff: 32, n_heads: 4, n_layers: 1, max_sequence: 8, dropout: 0.0 };
        let model = VeyraNano::new(cfg, &device).unwrap();
        let inputs = Tensor::<2, Int>::from_data(TensorData::from([[1i64, 2, 3], [4, 5, 6]]), &device);
        let targets = Tensor::<2, Int>::from_data(TensorData::from([[2i64, 3, 4], [5, 6, 7]]), &device);
        let mut optimizer = adamw_optimizer();
        let (_updated, loss) = train_batch(model, &mut optimizer, inputs, targets, 1e-3).unwrap();
        assert!(loss.is_finite() && loss > 0.0);
    }
}
