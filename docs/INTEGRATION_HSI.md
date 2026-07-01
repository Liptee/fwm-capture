# Интеграция с fw_monitor_hs / HSBuilder

| Компонент | Пакет |
|-----------|--------|
| Библиотека | `fw_monitor_hs` wheel → Python-пакет `hs` |
| Сборщик | `hs.HSBuilder` (`from hs import hsbuilder`) |
| Параметры | `hs.load_build_metadata()` / `hs.save_build_metadata()` |
| Куб HSI | `hs.HSImage` (`from hs import load_hsi, save_hsi`) |
| Цветосинтез | `hs.core.hs_image.hsi2rgb()` |

## Установка

Требуется **Python 3.10**. Wheel в корне репозитория (платформо-специфичный):

```bash
python3.10 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
```

`requirements-dev.txt` устанавливает локальный wheel `fw_monitor_hs-0.0.6-cp310-cp310-macosx_11_0_arm64.whl`.

macOS (GDAL для GeoTIFF/ENVI):

```bash
brew install gdal
pip install "GDAL==$(gdal-config --version)"
```

## Сборка HSI из AVI (как в builder_demo.ipynb)

```python
from hs import hsbuilder, load_build_metadata

build_params = load_build_metadata("data/recordings/scan_001_build_params.json")

builder = hsbuilder(
    path_to_hs_source="data/recordings/scan_001.avi",
    source_data_type="video",
    build_params=build_params,
)
builder.build_hsi()
hsi = builder.get_hsi()
hsi.save("data/hsi/result.tiff")
```

Для 16-bit записей с PNG-последовательностью:

```python
builder = hsbuilder(
    path_to_hs_source="data/recordings/scan_001_frames",
    source_data_type="images",
    build_params=build_params,
)
```

## Веб-сервис

`services/hsi/service.py` — адаптер `HSIBuilderAdapter` вызывает `HSBuilder` и сохраняет TIFF/ENVI.

`HSI_BACKEND=mock` — заглушка без установленной библиотеки.

## Метаданные записи

`{stem}_build_params.json` — формат `load_build_metadata()`, создаётся при записи скана (`tis_camera/build_metadata.py`).
