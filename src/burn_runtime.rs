//! Burn backend bootstrap. This verifies real automatic differentiation on the selected backend.
use burn::prelude::*;
pub fn autodiff_smoke_test()->Result<f32,String>{
 let device=Device::flex().autodiff();
 let x=Tensor::<2>::ones([2,2],&device).require_grad();
 let loss=(x.clone()*3.0).sum();
 let grads=loss.backward();
 let grad=x.grad(&grads).ok_or_else(||"Burn did not return input gradients".to_string())?;
 let values=grad.into_data().to_vec::<f32>().map_err(|e|format!("{e:?}"))?;
 if values.len()!=4||values.iter().any(|v|(*v-3.0).abs()>1e-5){return Err(format!("unexpected autodiff gradient: {values:?}"));}
 Ok(loss.into_data().to_vec::<f32>().map_err(|e|format!("{e:?}"))?[0])
}
#[cfg(test)]mod tests{#[test]fn burn_autodiff_computes_gradients(){let loss=super::autodiff_smoke_test().expect("Burn autodiff smoke test");assert!((loss-12.).abs()<1e-5);}}
