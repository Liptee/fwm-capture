# Документация проекта HSI Web

Веб-интерфейс управления гиперспектральной системой съёмки и обработки.

**Быстрый старт (установка и запуск):** см. [README.md](../README.md) в корне репозитория.

## Содержание

| Документ | Описание |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | Общая архитектура системы, сервисы, потоки данных |
| [PROJECT_STRUCTURE.md](./PROJECT_STRUCTURE.md) | Структура каталогов и модулей репозитория |
| [API.md](./API.md) | REST / WebSocket API веб-сервиса |
| [SERVICES.md](./SERVICES.md) | Детальное описание сервисов съёмки и сборки HSI |
| [FRONTEND.md](./FRONTEND.md) | Вкладки UI, состояния, взаимодействие с API |
| [DATA_MODELS.md](./DATA_MODELS.md) | Форматы файлов, хранение, калибровка |
| [INTEGRATION_HSI.md](./INTEGRATION_HSI.md) | Локальная сборка HSI и совместимость форматов |
| [CAMERA_PERFORMANCE.md](./CAMERA_PERFORMANCE.md) | Аудит скорости записи, случай Windows 9 FPS и варианты оптимизации |
| [DEPLOYMENT.md](./DEPLOYMENT.md) | Развёртывание, зависимости, платформы |
| [ROADMAP.md](./ROADMAP.md) | Этапы реализации и будущие расширения |

## Current status

| Component | Status |
|---|---|
| Camera `tis_camera/` | IC4 (Windows/Linux) + Aravis (macOS) |
| Web API + React UI | Implemented |
| Capture (preview, recording) | Implemented |
| HSI build (local engine) | Implemented |

## Quick start

See [README.md](../README.md) for setup and launch instructions.
