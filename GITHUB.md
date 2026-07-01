# Preparing the repository for GitHub

## Before the first commit

1. **Do not commit secrets** — `config/settings.yaml`, `.env`, API keys, camera serials in local notes.
2. **Do not commit environments** — `.venv/`, `frontend/node_modules/`.
3. **Do not commit build artifacts** — `frontend/dist/` (rebuilt by `npm run build` on each machine).
4. **Do not commit runtime data** — recordings, HSI cubes, job JSON under `data/` (see `.gitignore`).
5. **Do commit** — source code, `data/calibration/default/`, `config/settings.example.yaml`, `.env.example`, docs, scripts.

Verify nothing large is staged:

```bash
git status
# large files under data/recordings, data/hsi, data/jobs should NOT appear
```

## Initialize and push

```bash
cd CSBS

git init
git add .
git status                    # review carefully
git commit -m "Initial commit: HSI web app with Windows and macOS camera support"

git branch -M main
git remote add origin https://github.com/<user>/<repo>.git
git push -u origin main
```

## Recommended `.gitignore` coverage

Already configured in `.gitignore`:

- `.venv/`, `node_modules/`, `frontend/dist/`
- `config/settings.yaml`, `.env`
- `data/recordings/*`, `data/hsi/*`, `data/jobs/*`, `data/exports/*`
- `logs/`, `.run/`

## Fresh clone setup (for collaborators)

```bash
git clone https://github.com/<user>/<repo>.git
cd CSBS
python3.10 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
cp config/settings.example.yaml config/settings.yaml

# macOS only:
brew install aravis gdal
pip install "GDAL==$(gdal-config --version)"

# Windows only: install IC4 + GenTL driver, then pip install as above

./scripts/start_all.sh          # or .\scripts\start_all.ps1 on Windows
```

## Optional: GitHub Actions

Not included yet. Future CI could run `pytest tests/` and `npm run build` on push.
