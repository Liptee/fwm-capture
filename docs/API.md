# REST и WebSocket API

Базовый URL: `http://localhost:8000/api/v1`

WebSocket: `ws://localhost:8000/ws`

Все ответы — JSON. Ошибки: `{ "detail": "..." }` (FastAPI standard).

---

## 1. Камера (Вкладка «Подключение» + «Поток»)

### GET `/camera/status`

Статус подключения и информация об устройстве.

**Response 200:**
```json
{
  "connected": true,
  "model": "DMM 37UX252-ML",
  "serial": "02524135",
  "vendor": "The Imaging Source Europe GmbH",
  "usb_speed": "high_speed",
  "preview_active": false,
  "recording_active": false
}
```

### POST `/camera/connect`

Подключить камеру.

**Body (optional):**
```json
{
  "serial": "02524135"
}
```

**Response 200:** `CameraStatus` (как выше, `connected: true`)

**Response 503:** камера не найдена / драйвер не установлен

### POST `/camera/disconnect`

Отключить камеру. Останавливает preview и запись.

**Response 200:** `{ "connected": false }`

### GET `/camera/modes`

Список режимов съёмки.

**Response 200:**
```json
{
  "modes": [
    {
      "id": "2048x1536@60",
      "width": 2048,
      "height": 1536,
      "fps": 60.0,
      "pixel_formats": ["Mono8", "Mono16"]
    }
  ]
}
```

### GET `/camera/properties`

Текущие настраиваемые параметры камеры (GenICam).

**Response 200:**
```json
{
  "properties": [
    {
      "id": "ExposureTime",
      "type": "float",
      "value": 10000.0,
      "min": 1.0,
      "max": 4000000.0,
      "unit": "us",
      "writable": true
    },
    {
      "id": "Gain",
      "type": "float",
      "value": 0.0,
      "min": 0.0,
      "max": 48.0,
      "unit": "dB",
      "writable": true
    }
  ]
}
```

### PATCH `/camera/properties`

Применить параметры без перезапуска (live).

**Body:**
```json
{
  "properties": {
    "ExposureTime": 5000.0,
    "Gain": 3.0
  }
}
```

**Response 200:** обновлённый список properties

---

## 2. Видеопоток (Вкладка «Просмотр»)

### POST `/camera/preview/start`

Запуск preview-потока.

**Body (optional):**
```json
{
  "mode": "2048x1536@30",
  "pixel_format": "mono8"
}
```

### POST `/camera/preview/stop`

Остановка preview.

### WebSocket `/ws/stream`

**Server → Client (binary):** JPEG-кадры, до 30 кадров/с. Передаётся последний доступный кадр.

Для управления задержкой интерфейс подключается к `/ws/stream?flow=ack`.
Для измерений используется `/ws/stream?flow=ack&stats=1`: перед каждым JPEG
передаётся JSON `{"type":"frame_stats","frame_number":123,"min":0,"max":65535,"bit_depth":16}`.
Min/max вычисляются по исходному кадру до преобразования в JPEG.
`statistics_y_start` и `statistics_y_end` в `POST /camera/preview/start` ограничивают
измерения строками `[Y начало, Y конец)` кадра после sensor ROI и биннинга.
Границы измерений не перезапускают захват. Метаданные включают `roi_y_start`,
`roi_y_end` и `frame_height`. Если область выходит за кадр, min/max равны `null`.
Без этих параметров измеряется весь кадр.

В интерфейсе спектральная область задаётся под Preview на «Съёмке», сохраняется
в браузере и применяется в «Сборке» как `roi_y_start` / `roi_y_end`.
Клиент отправляет текст `ack` после декодирования каждого JPEG; до подтверждения
сервер не отправляет следующий кадр. Промежуточные кадры пропускаются, поэтому
медленный клиент не накапливает очередь. Если подтверждение не приходит за 10 с,
соединение закрывается. Подключение без `flow=ack` сохраняет обычный поток без подтверждений.

Интерфейс автоматически восстанавливает соединение после обрыва или отсутствия
кадров (5 с, с увеличением ожидания для длинной экспозиции). Настройки записи
60/120 кадров/с не зависят от ограничения Preview.

---

## 3. Съёмка (Вкладка «Съёмка»)

### POST `/recording/start`

Унифицированный режим: Start + опциональный таймер.

**Body:**
```json
{
  "exposure_us": 10000.0,
  "frame_interval_ms": 16.67,
  "pixel_format": "mono16",
  "gain_db": 0.0,
  "mode": null,
  "roi": { "x": 0, "y": 100, "width": 2048, "height": 200 },
  "max_duration_s": 300.0,
  "output_name": "scan_001",
  "calibration_profile": "default",
  "frame_orientation": "v"
}
```

| Поле | Описание |
|---|---|
| `frame_interval_ms` | Интервал между спектральными кадрами (мс) |
| `mode` | `null` — максимальное разрешение сенсора |
| `max_duration_s` | `null` — только ручной Stop; число — автоостановка |
| `output_name` | Имя без расширения; видео → `data/recordings/{name}.avi` |
| `frame_orientation` | `h` или `v` — ориентация щели для `HSBuilder` |

**Response 202:**
```json
{
  "recording_id": "rec_20250623_001",
  "status": "recording",
  "file_path": null,
  "metadata_path": null
}
```

Файлы после завершения:
- `data/recordings/scan_001.avi` (или каталог `scan_001_frames/` при fallback PNG)
- `data/recordings/scan_001_build_params.json` — совместим с `fw-monitor load_build_metadata()`

### POST `/recording/{recording_id}/stop`

Ручная остановка.

**Response 200:**
```json
{
  "recording_id": "rec_20250623_001",
  "status": "completed",
  "duration_s": 47.3,
  "frame_count": 2838,
  "file_path": "data/recordings/scan_001.avi",
  "metadata_path": "data/recordings/scan_001_build_params.json",
  "source_data_type": "video"
}
```

### GET `/recording/{recording_id}`

Текущий статус записи.

**Response 200:**
```json
{
  "recording_id": "rec_20250623_001",
  "status": "recording",
  "elapsed_s": 12.5,
  "frame_count": 750,
  "file_path": "data/recordings/scan_001.avi"
}
```

### GET `/recordings`

Список завершённых записей.

---

## 4. Сборка HSI (Вкладка «Сборка»)

### GET `/hsi/presets`

Доступные пресеты сборки из `build_csi`.

### GET `/hsi/calibration`

Текущая калибровка (ROI, wavelengths).

### POST `/hsi/build`

Запуск сборки (асинхронно). Если `output_name` не задан, используется имя источника
без расширения или суффикса `_frames`: `scan.avi` / `scan_frames` → `scan.tiff`
(для ENVI — `scan.dat` + `scan.hdr`). Интерфейс не запрашивает имя результата.

**Body:**
```json
{
  "source_path": "data/recordings/scan_001.avi",
  "metadata_path": "data/recordings/scan_001_build_params.json",
  "data_source": "video",
  "calibration_profile": "default"
}
```

**Response 202:**
```json
{
  "job_id": "build_20250623_001",
  "status": "queued"
}
```

### GET `/hsi/build/{job_id}`

Статус задачи.

**Response 200:**
```json
{
  "job_id": "build_20250623_001",
  "status": "running",
  "progress": 0.42,
  "stage": "reconstruction",
  "message": "Processing line 850/2048"
}
```

### POST `/hsi/build/{job_id}/cancel`

Отмена сборки.

### GET `/hsi/build/{job_id}/result`

Результат после `status: completed`.

```json
{
  "job_id": "build_20250623_001",
  "hsi_path": "data/hsi/hsi_001.hsi",
  "bands": 224,
  "width": 2048,
  "height": 1500,
  "wavelengths_nm": [400.0, 402.5, "..."]
}
```

### WebSocket `/ws/jobs/{job_id}`

Стрим прогресса сборки.

```json
{
  "type": "progress",
  "progress": 0.65,
  "stage": "export",
  "message": "..."
}
```

---

## 5. Просмотр HSI (Вкладка «Просмотр»)

### GET `/hsi/{hsi_id}/info`

Метаданные куба.

### GET `/hsi/{hsi_id}/band/{index}`

Один спектральный канал (PNG/JPEG для отображения).

**Query:** `?format=png&normalize=true`

### GET `/hsi/{hsi_id}/spectrum`

Спектр в точке.

**Query:** `?x=512&y=256`

**Response:**
```json
{
  "x": 512,
  "y": 256,
  "wavelengths_nm": [400, 402, "..."],
  "values": [0.12, 0.15, "..."]
}
```

### POST `/hsi/{hsi_id}/rgb`

Цветосинтез (через библиотеку ComplexData / simplified).

**Body:**
```json
{
  "mode": "simplified",
  "r_band": 650,
  "g_band": 550,
  "b_band": 450
}
```

**Response:** URL или base64 PNG

### POST `/hsi/{hsi_id}/export`

Экспорт на диск.

**Body:**
```json
{
  "format": "geotiff",
  "include_sidecars": true,
  "bands": "all"
}
```

**Поддерживаемые `format`:** `geotiff`, `tiff`, `mat`, `npy`, `dat`, `hsi`

---

## 6. Файлы

### GET `/files/recordings`

### GET `/files/hsi`

### GET `/files/download?path=...`

Скачивание с проверкой sandbox (только `data/`).

---

## 7. Коды ошибок

| HTTP | Ситуация |
|---|---|
| 400 | Невалидные параметры |
| 404 | Запись / job / файл не найден |
| 409 | Камера занята (идёт запись) |
| 503 | Камера не подключена / build_csi недоступен |
| 500 | Внутренняя ошибка |

---

## 8. OpenAPI

Автогенерация: `http://localhost:8000/docs` (Swagger UI) после запуска FastAPI.

Pydantic-модели — в `shared/schemas/`.
