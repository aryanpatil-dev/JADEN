# JADEN — Portable Offline Neural Core

JADEN is a zero-install, offline AI workspace designed to run directly from a USB drive on Windows or via OTG storage on Android (Termux). Powered by `llama.cpp` (`llama-server`), a local PowerShell JSON chat-storage sidecar, and a custom web interface, JADEN boots a local LLM and persists conversations directly back to the drive.

## Features

- **100% Offline & Portable**: Runs straight off removable storage (`jaden.bat` on Windows, `jaden-android.sh` on Android/Termux) with no cloud APIs or host installation.
- **Persistent USB Chat Storage**: `runtime/jaden-store.ps1` runs a localhost-only (`127.0.0.1`) HTTP storage sidecar bound to the UI origin, writing conversations atomically (`.part` → `.json`) to `data/conversations/` so pulling the drive won't corrupt saved chats.
- **Custom Web Interface (`interface/`)**:
  - Dark & Light theme toggle
  - Collapsible sidebar with conversation search, JSON import/export, and purge controls
  - Live tuning drawer (Temperature, Top-P, Max Tokens, Lite mode, System Directive)
  - Deep Think toggle, token/s (`tok/s`) speed readout, image staging support (requires `mmproj`), and quick-start presets (Code Assistant, Deep Math & Logic, Study Architect)
- **Safe Eject Lifecycle**: `jaden.bat` handles clean shutdown of `llama-server.exe` (and automatically terminates the storage sidecar) before you unplug your USB drive.

## Screenshots

### Web Interface (Dark Mode & Sidebar)
![JADEN Web Interface with Sidebar](Interface_dark_mode.png)
![JADEN Web Interface Focused View](Dark_mode.png)

### Portable Launcher (`jaden.bat`)
![JADEN Booting Weights](Command%20Interface.png)
![JADEN Active Core & Safe Eject](Running%20cmd%20screen.png)

## Project Structure

```text
.
├── config/
│   └── settings.json          # Model filename, host/port, threads, context size, GPU layers
├── data/
│   └── conversations/         # Saved JSON chat sessions (gitignored)
├── interface/
│   ├── index.html             # Web UI layout
│   ├── style.css              # Styling & themes
│   └── app.js                 # Streaming client, tuning controls, and storage sync
├── models/                    # Place your .gguf model file here (gitignored)
├── runtime/
│   ├── jaden-store.ps1        # Localhost-only atomic JSON chat storage service
│   └── ...                    # Place llama-server.exe and DLLs here (gitignored)
├── jaden.bat                  # Windows portable launcher
└── jaden-android.sh           # Android (Termux) OTG launcher
```

## Setup

1. **Add `llama.cpp` binaries**: Download the Windows `llama.cpp` release containing `llama-server.exe` and its required `.dll` files and place them in `runtime/`.
2. **Add a GGUF model**: Download a GGUF model (e.g., `Qwen_Qwen3.5-4B-Q4_K_M.gguf`) into `models/`.
3. **Configure (`config/settings.json`)**:
   ```json
   {
     "assistant_name": "JADEN",
     "model_file": "Qwen_Qwen3.5-4B-Q4_K_M.gguf",
     "host": "127.0.0.1",
     "port": 8080,
     "threads": 4,
     "context_size": 2048,
     "gpu_layers": 0
   }
   ```

## Usage

### Windows
Double-click `jaden.bat` (or run it from terminal). JADEN will load the model weights, start the chat storage helper on `port + 1`, and open `http://127.0.0.1:8080` in your browser. Press any key in the console window to shut down safely before ejecting the drive.

### Android (Termux via OTG)
Ensure `llama-server` is available in Termux, update the model path in `jaden-android.sh` if needed, and run:
```bash
bash jaden-android.sh
```
