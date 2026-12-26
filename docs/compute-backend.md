# Veyra Nano compute backend decision

Veyra Nano uses Burn 0.22.1 as its Rust tensor, automatic differentiation, training and compute-backend framework.

Enabled Cargo features: std, train, wgpu and flex. WGPU provides a cross-platform GPU path over Vulkan, DirectX 12, Metal and other supported graphics APIs. Flex is a portable pure-Rust CPU fallback. Burn supports autodiff and training utilities. Actual device availability and performance must be tested on each target machine; an integrated GPU is not guaranteed to be supported or faster.

Rattle is not part of Veyra Nano. No Rattle dependency, compiler or custom language will be required. The old qe-rattle experiment is retired. Use Rust plus Burn; only introduce a dedicated compute DSL if profiling later proves it necessary.

Run `Veyra.exe burn-check` to execute the Burn autodiff smoke test. This is not the Transformer training pipeline.


## Nextgen explicit runtime selection (experimental)

Flex CPU remains default. On a machine with a compatible Intel graphics driver:

```powershell
$env:VEYRA_BACKEND = "intel"
$env:VEYRA_GPU_INDEX = "0"
Veyra.exe gpu-check
# Then use the same backend for training/evaluation/chat.
# For Intel Arc discrete adapters, select "intel-discrete".
# Restore the CPU correctness path:
$env:VEYRA_BACKEND = "cpu"
Veyra.exe burn-check
```

The WGPU adapter is explicitly initialized, and Intel mode checks the reported
adapter name. No silent substitution of CPU or another vendor is allowed.
An actual Intel-hardware gradient test and benchmark are still required before
claiming this path works on a specific Intel GPU. No Intel device is assumed on
GitHub-hosted runners; the ordinary CI continues to exercise Flex CPU.
