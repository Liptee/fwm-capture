# CSBS — Hyperspectral Scan & Build System

Web application for **line-scan hyperspectral imaging** with The Imaging Source **DMM 37UX252-ML** camera: connect, live preview, record push-broom scans, and assemble HSI cubes using the **fw_monitor_hs** library (Python package `hs`).

The connection page also supports an optional **YC Onion BLE motorized slider**:
device discovery, connection and battery status, manual jog, and selection of
A/B scan endpoints. Close the YC Onion companion app before connecting, since
only one BLE central can own the slider connection at a time.

| Platform | Camera backend | Web UI | HSI build |
|----------|----------------|--------|-----------|
| Windows 10/11 x64 | IC4 (GenTL USB3 Vision) | Yes | Yes (install matching `fw_monitor_hs` wheel) |
| Linux x64 | IC4 | Yes | Yes (install matching `fw_monitor_hs` wheel) |
| macOS (Apple Silicon) | Aravis | Yes | Yes (wheel included in repo) |

---

## Requirements

| Component | Version / note |
|-----------|----------------|
| **Python** | **3.10** (CPython; required by `fw_monitor_hs` wheel) |
| **Node.js** | 18+ (to build the React UI) |
| **HSI library** | `fw_monitor_hs` wheel → imports as `hs` |
| **Camera (Windows/Linux)** | IC Imaging Control 4 + GenTL USB3 Vision driver |
| **Camera (macOS)** | Aravis (`brew install aravis`) |

---

## Quick start

### 1. Clone and virtual environment

```bash
git clone <your-repo-url> CSBS
cd CSBS

python3.10 -m venv .venv          # Windows: py -3.10 -m venv .venv
```

**Windows (PowerShell)**

```powershell
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt -r requirements-dev.txt
```

**macOS / Linux**

```bash
source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
```

`requirements-dev.txt` installs web/API dependencies and the **HSI wheel** from the repo root (see below).

### 2. HSI library (`fw_monitor_hs`)

The project no longer uses a local `fw-monitor/` source tree. HSI assembly, true-color synthesis, and related tools come from the **`fw_monitor_hs`** pip package, which provides the `hs` module (same API as in `builder_demo.ipynb`):

```python
from hs import hsbuilder, load_build_metadata, load_hsi, save_hsi
```

**macOS Apple Silicon (included in this repo)**

The wheel is committed at the repository root:

```
fw_monitor_hs-0.0.6-cp310-cp310-macosx_11_0_arm64.whl
```

It is installed automatically when you run `pip install -r requirements-dev.txt`. To install manually:

```bash
source .venv/bin/activate
pip install ./fw_monitor_hs-0.0.6-cp310-cp310-macosx_11_0_arm64.whl
```

Verify:

```bash
python -c "from hs import hsbuilder, load_build_metadata; print('fw_monitor_hs OK')"
```

> **Note:** The first `import hs` can take 30–60 seconds (heavy dependencies). Later imports are fast.

**Windows / Linux**

Use a **cp310** wheel built for your OS and architecture from your `fw_monitor_hs` distribution. Place it in the project root and either:

- edit the wheel filename in `requirements-dev.txt`, or  
- install directly: `pip install ./fw_monitor_hs-<version>-cp310-<platform>.whl`

**Development without HSI hardware/library**

Set `HSI_BACKEND=mock` in `.env` to run the UI and API without `fw_monitor_hs` (build jobs return mock output).

### 3. Configuration

```bash
cp config/settings.example.yaml config/settings.yaml
cp .env.example .env             # optional overrides
```

Default calibration: `data/calibration/default/`.

### 4. Platform-specific — camera

#### Windows

1. Install [IC Imaging Control 4 SDK](https://www.theimagingsource.com/en-us/support/download/)
2. Install **GenTL USB3 Vision driver** (37U series)
3. `imagingcontrol4` is installed via `requirements.txt`

#### macOS

```bash
brew install aravis
```

Camera access uses **Aravis** (IC4 is not available on macOS). Verify:

```bash
source .venv/bin/activate
python check_camera.py
```

### 5. Frontend

```bash
cd frontend
npm install
npm run build
```

Production mode serves the built UI from `frontend/dist/` on port 8000.

---

## Running the server

### Production (API + built UI on one port)

**Windows**

```powershell
.\scripts\start_all.ps1
# open http://localhost:8000
```

**macOS / Linux**

```bash
chmod +x scripts/*.sh
./scripts/start_all.sh
# open http://localhost:8000
```

Shortcut (macOS/Linux): `./scripts/run_web.sh`

### Development (hot reload)

**Windows:** `.\scripts\start_all.ps1 -Dev` — UI `http://localhost:5173`, API `http://localhost:8000`

**macOS / Linux:** `./scripts/start_all.sh --dev`

### Stop

| Platform | Command |
|----------|---------|
| Windows | `.\scripts\stop_all.ps1` |
| macOS / Linux | `./scripts/stop_all.sh` |
| Foreground server | `Ctrl+C` |

---

## Recording & HSI workflow

| Mode | Capture | HSI source |
|------|---------|------------|
| **8-bit** | Mono8 → MJPEG AVI | `data/recordings/<name>.avi` |
| **16-bit** | Mono16 → lossless AVI, then PNG extraction | `data/recordings/<name>_frames/` |

On the **Съёмка** page you can choose frame rate (60 / 120 fps at 2048×1536) and bit depth (8-bit or 16-bit).

Metadata for HSI build is written as `data/recordings/<name>_build_params.json` (compatible with `hs.load_build_metadata()`).

On **Сборка**, pick the recording (for 16-bit scans, select the `*_frames` folder). Build uses `HSBuilder` from `fw_monitor_hs`.

More detail: [docs/INTEGRATION_HSI.md](docs/INTEGRATION_HSI.md)

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `HSI_BACKEND` | `fw_monitor_hs` | `fw_monitor_hs` or `mock` (`fw-monitor` is accepted as alias) |
| `DATA_DIR` | `./data` | Runtime data root |
| `CALIBRATION_PROFILE` | `default` | Subfolder under `data/calibration/` |

See [.env.example](.env.example).

---

## CLI tools

```bash
source .venv/bin/activate
python check_camera.py
python list_modes.py
python capture_video.py --output data/recordings/scan.avi --exposure 10000 --duration 5
```

---

## Project layout

```
CSBS/
├── services/web_api/              FastAPI app + static UI
├── services/capture/              Camera, preview, recording
├── services/hsi/                  HSI build adapter (fw_monitor_hs / `hs`)
├── tis_camera/                    Camera drivers (IC4 + Aravis)
├── fw_monitor_hs-*.whl            HSI library wheel (Python 3.10, platform-specific)
├── frontend/                      React UI (Vite)
├── data/                          Runtime output (mostly git-ignored)
├── config/                        settings.yaml (local, not committed)
└── docs/                          Architecture & API docs
```

More detail: [docs/README.md](docs/README.md)

---

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `No module named 'hs'` | Use Python 3.10 venv; run `pip install -r requirements-dev.txt` or install the wheel manually |
| Wrong Python version in venv | `rm -rf .venv && python3.10 -m venv .venv` then reinstall |
| `npm run build` fails on macOS (`bad interpreter`) | Files copied via Telegram may be quarantined: `xattr -dr com.apple.quarantine frontend/node_modules` |
| Build metadata not found for `*_frames` | Metadata file must be `<name>_build_params.json` (not `<name>_frames_build_params.json`) |
| HSI TIFF save/load fails | Reinstall deps: `pip install -r requirements-dev.txt` (`rasterio` is pulled in via `fw_monitor_hs`) |

---

## Publishing to GitHub

See [GITHUB.md](GITHUB.md) for first-time `git init`, what is ignored, and a suggested first commit.

---

## License

Add your license before public release.
