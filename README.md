# CSBS — Hyperspectral Scan & Build System

Web application for **line-scan hyperspectral imaging** with The Imaging Source **DMM 37UX252-ML** camera: connect, live preview, record push-broom scans, and assemble HSI cubes with the local **CSBS HSI engine** in `services/hsi/`.

| Platform | Camera backend | Web UI | HSI build |
|----------|----------------|--------|-----------|
| Windows 10/11 x64 | IC4 (GenTL USB3 Vision) | Yes | Yes (local engine) |
| Linux x64 | IC4 | Yes | Yes (local engine) |
| macOS (Apple Silicon) | Aravis | Yes | Yes (local engine) |

---

## macOS desktop application

An offline **CSBS.app** can be built for **Apple Silicon, macOS 26+**:

```bash
./scripts/build_macos.sh
```

Outputs: `dist/macos/CSBS.app` and `dist/macos/CSBS-macOS-arm64.zip`.
The current release is in `dist/macos-0.3.6/` (version 0.3.6, build 9).
The app includes Python, the built React UI, HSI libraries, Aravis and FFmpeg.
User data is stored separately in `~/Library/Application Support/CSBS/`.
See [macOS app installation and verification](docs/MACOS_APP.md) for build
prerequisites, signing limitations and runtime checks.

---

## Windows desktop application

The Windows x64 installer includes the application, Python, IC4 SDK and FFmpeg.
User data is stored separately in `%LOCALAPPDATA%\CSBS` and preserved on uninstall.
Camera capture requires the official IC4 GenTL driver installed separately.

The macOS cross-packaging outputs are under `dist/windows-portable-0.3.6/`, including
`CSBS-0.3.6-Windows-x64-Setup.exe`. Windows execution must be verified on Windows.
For a native Windows build, run:

```powershell
.\scripts\build_windows.ps1 -PythonExe python -Version 0.3.6
```

See [Windows installation, build and verification](docs/WINDOWS_APP.md).

---

## Requirements

| Component | Version / note |
|-----------|----------------|
| **Python** | **3.10+** (macOS desktop build tested with 3.10) |
| **Node.js** | 18+ (to build the React UI) |
| **HSI processing** | Local Python code, NumPy, OpenCV, tifffile |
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

`requirements-dev.txt` installs the web/API and local image-processing dependencies. No HSI wheel, GDAL, PyTorch, SciPy or dashboard framework is required.

### 2. Local HSI processing

The runtime uses the implementations in `services/hsi/`:

- `builder.py`: push-broom cube assembly from RAW, AVI/MP4 or image sequences;
- `cube.py` and `formats.py`: cube data, TIFF and ENVI read/write;
- `color.py`: the existing simplified three-band colour preview.

The recording metadata JSON format and existing TIFF/ENVI files remain supported.
The build pipeline keeps orientation, spectral ROI, rotation, 8/16-bit values and
optional dark-current subtraction. The **Темновые токи** page collects reusable
exposure/gain profiles; see [dark-current profiles](docs/DARK_CURRENT.md).
UAV/GPS and snapshot reconstruction are outside
this application's current workflow; unsupported calibration models fail explicitly.

```bash
python -c "from services.hsi.builder import build_cube; print('CSBS HSI OK')"
```

Set `HSI_BACKEND=mock` to run build jobs with mock output for UI development.
The default backend is `native`; the old `fw_monitor_hs` and `fw-monitor` values
remain accepted as aliases for the local implementation.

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
| **RAW 8/16-bit (default UI)** | Original Mono8/Mono16, uncompressed | `data/recordings/<name>.raw` |
| **AVI 8-bit** | Mono8 → MJPEG AVI | `data/recordings/<name>.avi` |
| **AVI 16-bit** | Mono16 → lossless AVI, then PNG extraction | `data/recordings/<name>_frames/` |

On the **Съёмка** page you can choose frame rate (60 / 120 fps at 2048×1536) and bit depth (8-bit or 16-bit).

Metadata for HSI build is written as `data/recordings/<name>_build_params.json` (read by `services.hsi.builder.load_build_metadata()`).

On **Сборка**, pick the `.raw` recording (for legacy 16-bit AVI scans, select the `*_frames` folder). Build uses the local push-broom implementation in `services/hsi/builder.py`.

RAW uses continuous IC4 QueueSink on Windows and Aravis streaming on macOS, with a bounded buffer pool and separate disk writer. Keep `.raw`, `.raw.json`, `.raw.frames`, and `_build_params.json` together. Completed RAW scans preserve 8/16-bit values and use the same calibrated HSI pipeline. Existing names are protected from overwrite; choose a new recording name.

Capture diagnostics show camera delivery FPS and writer FPS separately, queue depth, frame losses, actual format and write latency. Unsupported counters display a dash; completed times stay fixed. RAW needs more disk space than compressed AVI. See [CAMERA_PERFORMANCE.md](docs/CAMERA_PERFORMANCE.md) for definitions and validation limits.

More detail: [docs/INTEGRATION_HSI.md](docs/INTEGRATION_HSI.md)

### Спектральная калибровка

На вкладке **Калибровка** выберите объект из корневого `calib.json` (спектралон или красный лазер), наведите на него камеру и выделите его полосу в Preview. Область можно задать мышью или координатами X/Y; конечные координаты не включаются. X выбирает участок объекта, Y указывает нужный спектральный порядок. Программа усредняет восемь свежих исходных кадров, сохраняя полный сигнал по строкам Y до JPEG-сжатия. Повторите измерение для других доступных объектов с тем же биннингом и ROI сенсора.

Свои эталоны можно добавить кнопкой **Загрузить JSON** рядом с выбором объекта. Один UTF-8 JSON-файл размером до 2 МБ может содержать несколько объектов в том же формате, что `calib.json`:

```json
{
  "Мой эталон": {
    "wavelengths": [400, 500, 600],
    "intensity": [10, 20, 15]
  }
}
```

Ключ — уникальное имя объекта (до 128 символов). `wavelengths` задаётся в нанометрах: положительные, строго возрастающие значения; `intensity` — соответствующие конечные числовые значения. Массивы должны иметь одинаковую длину, не менее трёх точек; постоянный спектр не подходит для определения шкалы. Необязательное поле `label` задаёт отображаемое название. Пример выше показывает структуру файла, а не реальный эталонный спектр.

Импорт добавляет объекты и не перезаписывает встроенные или ранее загруженные эталоны. Если имя занято или хотя бы один объект некорректен, весь файл отклоняется без частичного импорта. Пользовательские эталоны сохраняются в `calibration/reference_objects/` внутри папки данных, доступны после перезапуска и обновления приложения. Добавление нового объекта не сбрасывает уже снятые измерения других неизменённых эталонов.

В разделе **Сохранённые профили** можно переименовать или удалить калибровку. Базовый профиль `default` нельзя удалить; удаление других профилей недоступно во время записи или сборки. Переименование сохраняет внутренний ID, спектральную область и сетку. Удаление не затрагивает исходные записи, сохранённую в них сетку или готовые кубы.

Кнопки **Переименовать эталон** и **Удалить эталон** управляют выбранным объектом. Переименование сохраняет уже снятые измерения. Удаление исключает его измерения из текущего расчёта; сохранённые калибровки с копиями эталонных спектров продолжают работать. Изменения названий и исключения встроенных объектов хранятся в `calibration/.reference-overrides.json`; корневой `calib.json` остаётся исходным ресурсом. Все изменения доступны после перезапуска.

Задайте диапазон длин волн, число каналов и направление спектра (автоматически либо рост/убывание длины волны с Y). Автоматический расчёт проверяет направление независимо от формы спектралона: при наличии общей узкой полосы вне выбранной области и симметричных повторений лазерной линии использует геометрию дифракционных порядков. Если такая проверка недоступна, выбирает направление по совпадению форм спектров. В режиме «Автоматически, допускает неравномерность» расчёт сравнивает линейную, квадратичную и кубическую монотонные модели длины волны по Y. Более сложная модель принимается только при заметном улучшении совпадения и достаточном числе спектральных особенностей. Режим «Только линейная» сохраняет возможность ограничить модель. По умолчанию учитываются сигнал и первая производная после мягкого сглаживания; производную можно отключить в настройках расчёта. Итоговые длины волн распределены равномерно в запрошенном диапазоне, а соответствующие строки Y при нелинейной модели неравномерны; результат явно показывает длины волн и соответствующие строки на обоих концах сетки. Для каждого объекта отдельно оцениваются положительный коэффициент яркости и смещение; объекты имеют одинаковый вес. Подгонка использует весь общий диапазон эталонов, включая лазерную линию вне желаемого диапазона съёмки. На выходе показаны Y начало/конец, список длин волн, дробные строки измерений и сравнение нормализованных спектров. В диагностике доступны графики первых производных по длине волны и их относительная ошибка. Новые зависимости для расчёта не требуются.

Сохранённый профиль доступен на вкладках **Съёмка** и **Сборка HSI**. Съёмка устанавливает его биннинг/ROI и записывает сетку в метаданные. При сборке выберите именованный профиль или **Из записи**; дробные строки линейно интерполируются в заданное число каналов с сохранением 8/16-битного типа. Несовместимая геометрия записи отклоняется. Несохранённые измерения доступны в текущем сеансе; профили хранятся в `data/calibration/` или `~/Library/Application Support/CSBS/calibration/` в macOS-приложении.

Результат по одному объекту, с насыщенным сигналом либо с направлением, оценённым по дифракционным полосам, предварительный: совпадение формы спектра не подтверждает абсолютную точность длин волн. Геометрическая проверка предполагает, что общая узкая полоса — нулевой порядок; для независимой проверки шкалы нужны две известные спектральные линии в выбранном порядке. Отдельный лазерный пик не определяет наклон шкалы. Отличия освещения и спектральной чувствительности этим методом не компенсируются; неравномерность оценивается только в пределах монотонной модели, а один узкий пик её не определяет; добавляйте независимые эталоны и оценивайте графики/предупреждения. Увеличение числа каналов сверх числа строк интерполирует сигнал и не повышает физическое разрешение.


---

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `HSI_BACKEND` | `native` | `native` or `mock` (old HSI backend names remain accepted) |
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
├── services/hsi/                  Local HSI builder, formats and colour preview
├── tis_camera/                    Camera drivers (IC4 + Aravis)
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
| Missing HSI processing dependency | Run `pip install -r requirements-dev.txt`; no external HSI wheel is needed |
| Wrong Python version in venv | `rm -rf .venv && python3.10 -m venv .venv` then reinstall |
| `npm run build` fails on macOS (`bad interpreter`) | Files copied via Telegram may be quarantined: `xattr -dr com.apple.quarantine frontend/node_modules` |
| Build metadata not found for `*_frames` | Metadata file must be `<name>_build_params.json` (not `<name>_frames_build_params.json`) |
| HSI TIFF save/load fails | Reinstall deps: `pip install -r requirements-dev.txt` (TIFF support uses `tifffile`) |

---

## Publishing to GitHub

See [GITHUB.md](GITHUB.md) for first-time `git init`, what is ignored, and a suggested first commit.

---

## License

Add your license before public release.
