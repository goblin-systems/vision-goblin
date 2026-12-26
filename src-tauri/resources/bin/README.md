Place packaged stable-diffusion.cpp runner binaries in this directory before bundling.

Backend-specific names searched by Vision Goblin:

- Windows: `sd-cli-vulkan.exe`, `sd-cli-cuda.exe`, `sd-cli-rocm.exe`, `sd-cli-metal.exe`, or `sd-cli-cpu.exe` (the older `sd-*`, `stable-diffusion-*`, and `stable-diffusion-cpp-*` prefixes also work)
- macOS/Linux: the same names without `.exe`
- Alternatively put a generically named runner (`sd-cli`, `sd`, `stable-diffusion`, or `stable-diffusion-cpp`) in a backend subdirectory such as `bin/vulkan/` or `bin/metal/`
- Unsuffixed runners at the root are treated as CPU runners

Auto selection prefers Metal on macOS and Vulkan on Windows/Linux, then falls back to CPU. Vulkan is the recommended PC package because it supports AMD, NVIDIA, and Intel GPUs without unreliable vendor detection. CUDA is NVIDIA-specific and ROCm is primarily the AMD/Linux path; select either explicitly when distributing those optimized runners.

Users can override packaged selection with a custom executable path in AI settings.

During development, runners placed here are discovered directly by `bun run tauri dev`. Keep each downloaded release together with its DLLs in the matching backend directory, for example `resources/bin/vulkan/sd-cli.exe`.
