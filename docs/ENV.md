# Окружение и запуск

## Требования

- Podman + `podman compose` (или `podman-compose`)
- Go 1.23+ и Node.js 22+ — только для локальной разработки без контейнеров

## Переменные окружения

Скопируй шаблон и подправь значения:

```bash
cp .env.example .env
```

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `APP_ENV` | `development` | `development` / `production` |
| `BACKEND_PORT` | `8080` | Порт Gin API на хосте |
| `FRONTEND_PORT` | `5173` | Порт Vite на хосте |
| `POSTGRES_HOST` | `postgres` | Хост БД (в compose — имя сервиса) |
| `POSTGRES_PORT` | `5432` | Порт Postgres на хосте |
| `POSTGRES_DB` | `f1trackbuilder` | Имя базы |
| `POSTGRES_USER` | `f1tb` | Пользователь БД |
| `POSTGRES_PASSWORD` | `change-me` | Пароль БД (обязательно поменять вне локалки) |
| `DATABASE_URL` | собирается из значений выше | Полный DSN для бэка |
| `CORS_ORIGINS` | `http://localhost:5173` | Разрешённые origin'ы, через запятую |
| `VITE_API_BASE_URL` | `http://localhost:8080` | Базовый URL API для фронта (вшивается в production-сборку) |
| `VITE_SATELLITE_TILES_URL` | Esri World Imagery | Тайлы спутника |
| `F1TB_VERSION` | `latest` | Тег GHCR-образов для `compose.release.yaml` |
| `TEST_DATABASE_URL` | пусто | DSN для интеграционного Go-теста store (в CI задаётся автоматически) |
| `ELEVATION_PROVIDER` | `terrarium` | Источник высот: `terrarium` (по умолчанию) |
| `ELEVATION_TILE_URL` | AWS Terrarium URL | Шаблон тайлов высот `{z}/{x}/{y}` |
| `ELEVATION_CACHE_TTL_HOURS` | `720` | TTL кэша высот в БД |
| `ELEVATION_TIMEOUT_SECONDS` | `10` | Таймаут запроса тайла высот |
| `ELEVATION_MAX_BATCH` | `512` | Максимум точек в одном запросе высот |
| `LOG_LEVEL` | `debug` | `debug` / `info` / `warn` / `error` |

## Запуск через Podman

Инфраструктура (только Postgres, удобно когда бэк/фронт гоняешь локально):

```bash
make infra-up
```

Всё приложение в контейнерах (dev-режим, исходники монтируются в контейнер):

```bash
make app-up
```

Production-подобный запуск готовых GHCR-образов:

```bash
cp .env.example .env
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

Или `make release-up`. Подробности — [RELEASE.md](RELEASE.md).

Остановка:

```bash
make down        # остановить, данные БД сохранить
make clean       # остановить и удалить volumes (сотрёт БД)
```

Логи и статус:

```bash
make logs
make ps
```

## Локальная разработка без контейнеров для app

1. Подними только БД: `make infra-up`.
2. В `.env` поставь `POSTGRES_HOST=localhost`.
3. Бэк:

```bash
cd backend
export $(grep -v '^#' ../.env | xargs)  # или используй direnv
go run ./cmd/api
```

4. Фронт:

```bash
cd frontend
npm install
npm run dev
```

5. Проверки:

```bash
make check
# или по отдельности:
cd backend && go test ./...
cd frontend && npm test
```

## Примечания

- `.env` в git не коммитим; коммитим только `.env.example`.
- Vite читает env из корня репозитория (`envDir: ".."`), поэтому один `.env` работает и для compose, и для `npm run dev`.
- Для продакшена `POSTGRES_PASSWORD` и любые ключи провайдеров берутся из секрет-стора, не из файла.
- При смене портов синхронизируй `CORS_ORIGINS` и `VITE_API_BASE_URL`.
- `VITE_API_BASE_URL` в production-образе вшивается на этапе сборки. Для удалённого сервера пересобери frontend-образ с нужным build-arg или задай repository variable `VITE_API_BASE_URL` в GitHub Actions.
- `ELEVATION_TILE_URL` по умолчанию указывает на публичный Terrarium; для production лучше зеркалировать тайлы/использовать свой провайдер.
