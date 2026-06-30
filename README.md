# CSBS — Hyperspectral Scan & Build System

Web application for **line-scan hyperspectral imaging** with The Imaging Source **DMM 37UX252-ML** camera: connect, live preview, record push-broom scans, and assemble HSI cubes via [fw-monitor](fw-monitor/).

| Platform | Camera backend | Web UI | HSI build |
|----------|----------------|--------|-----------|
| Windows 10/11 x64 | IC4 (GenTL USB3 Vision) | Yes | Yes |
| Linux x64 | IC4 | Yes | Yes |
| macOS (Apple Silicon) | Aravis | Yes | Yes (requires GDAL) |

---

## Quick start

### 1. Clone and create virtual environment

```bash
git clone <your-repo-url> CSBS
cd CSBS

python3 -m venv .venv          # Windows: py -3 -m venv .venv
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

### 2. Configuration

```bash
cp config/settings.example.yaml config/settings.yaml
cp .env.example .env             # optional overrides
```

Default calibration lives in `data/calibration/default/` (committed).

### 3. Platform-specific dependencies

#### Windows — camera

1. Install [IC Imaging Control 4 SDK](https://www.theimagingsource.com/en-us/support/download/)
2. Install **GenTL USB3 Vision driver** (37U series)
3. `imagingcontrol4` is installed automatically via `requirements.txt`

#### macOS — camera

```bash
brew install aravis
```

Camera access uses **Aravis** (not IC4). Verify:

```bash
source .venv/bin/activate
python check_camera.py
```

#### macOS — HSI build (GeoTIFF / ENVI export)

```bash
brew install gdal
pip install "GDAL==$(gdal-config --version)"
```

#### Frontend (all platforms)

Install [Node.js 18+](https://nodejs.org/). Required to build the UI (`frontend/dist/`).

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

Shortcut (macOS/Linux only):

```bash
./scripts/run_web.sh
```

### Development (hot reload)

**Windows**

```powershell
.\scripts\start_all.ps1 -Dev
# UI:  http://localhost:5173
# API: http://localhost:8000
```

**macOS / Linux**

```bash
./scripts/start_all.sh --dev
```

### Stop

| Platform | Command |
|----------|---------|
| Windows | `.\scripts\stop_all.ps1` |
| macOS / Linux | `./scripts/stop_all.sh` |
| Foreground server | `Ctrl+C` |

---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `HSI_BACKEND` | `fw-monitor` | `fw-monitor` or `mock` |
| `DATA_DIR` | `./data` | Runtime data root |
| `CALIBRATION_PROFILE` | `default` | Subfolder under `data/calibration/` |

See [.env.example](.env.example).

---

## CLI tools

```bash
python check_camera.py
python list_modes.py
python capture_video.py --output data/recordings/scan.avi --exposure 10000 --duration 5
```

---

## Project layout

```
CSBS/
├── services/web_api/     FastAPI app + static UI
├── services/capture/     Camera, preview, recording
├── services/hsi/         HSI build adapter (fw-monitor)
├── tis_camera/           Camera drivers (IC4 + Aravis)
├── fw-monitor/           HSI assembly library
├── frontend/             React UI (Vite)
├── data/                 Runtime output (mostly git-ignored)
├── config/               settings.yaml (local, not committed)
└── docs/                 Detailed architecture & API docs
```

More detail: [docs/README.md](docs/README.md)

---

## Publishing to GitHub

See [GITHUB.md](GITHUB.md) for first-time `git init`, what is ignored, and a suggested first commit.

---

## License

Add your license before public release.
