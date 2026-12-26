//! Explicit device selection; CPU is the default correctness path.
use burn::{prelude::*, tensor::DeviceKind};

fn configured_device(choice: &str, index: usize) -> Result<(Device, String), String> {
    if choice == "cpu" || choice == "flex" {
        return Ok((Device::flex(), "Flex CPU".into()));
    }
    if choice == "cuda" {
        #[cfg(feature = "cuda")]
        { return Ok((Device::cuda(index), format!("CUDA GPU {index}"))); }
        #[cfg(not(feature = "cuda"))]
        { return Err("CUDA support requires cargo build --features cuda; use the CPU/WGPU portable build otherwise".into()); }
    }
    let kind = match choice {
        "wgpu" => DeviceKind::DefaultDevice,
        "intel" | "integrated" => DeviceKind::IntegratedGpu(index),
        "discrete" | "intel-discrete" => DeviceKind::DiscreteGpu(index),
        _ => return Err("VEYRA_BACKEND must be cpu, wgpu, integrated, discrete, intel, intel-discrete or cuda".into()),
    };
    // Explicit initialization returns adapter failures rather than silently
    // substituting a random backend. The user can opt back into Flex.
    let device = Device::wgpu_options().device_kind(kind).init()
        .map_err(|e| format!("WGPU initialization failed: {e:?}. Set VEYRA_BACKEND=cpu for the portable fallback."))?;
    let identity = device.identity().ok_or("WGPU did not report the adapter identity")?;
    let name = identity.name.to_string();
    if (choice == "intel" || choice == "intel-discrete") && !name.to_ascii_lowercase().contains("intel") {
        return Err(format!("Adapter is {name}, not a reported Intel GPU; select another VEYRA_GPU_INDEX or cpu"));
    }
    Ok((device, format!("WGPU: {name}")))
}

pub fn select_device(training: bool) -> Result<(Device, String), String> {
    let choice=std::env::var("VEYRA_BACKEND").unwrap_or_else(|_|"cpu".into());
    let index=std::env::var("VEYRA_GPU_INDEX").ok().map(|s|s.parse::<usize>()).transpose()
        .map_err(|_|"VEYRA_GPU_INDEX must be a nonnegative integer")?.unwrap_or(0);
    let (device,name)=configured_device(&choice,index)?;
    Ok((if training {device.autodiff()} else {device},name))
}
pub fn autodiff_smoke_test_on(device: &Device)->Result<f32,String>{
    let x=Tensor::<2>::ones([2,2],device).require_grad();
    let loss=(x.clone()*3.0).sum();
    let grads=loss.backward();
    let grad=x.grad(&grads).ok_or_else(||"Burn did not return input gradients".to_string())?;
    let values=grad.into_data().to_vec::<f32>().map_err(|e|format!("{e:?}"))?;
    if values.len()!=4||values.iter().any(|v|(*v-3.0).abs()>1e-5){return Err(format!("unexpected autodiff gradient: {values:?}"));}
    Ok(loss.into_data().to_vec::<f32>().map_err(|e|format!("{e:?}"))?[0])
}
pub fn autodiff_smoke_test()->Result<f32,String>{
    autodiff_smoke_test_on(&Device::flex().autodiff())
}
#[cfg(test)]
mod tests {
    #[test]fn burn_autodiff_computes_gradients(){
        let loss=super::autodiff_smoke_test().expect("Burn autodiff smoke test");
        assert!((loss-12.).abs()<1e-5);
    }
    #[test]fn invalid_device_fails_before_initialization(){
        assert!(super::configured_device("missing",0).is_err());
    }
}
