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
| `AUTH_ACCESS_TTL_MINUTES` | `60` | Время жизни access-токена (1 час) |
| `AUTH_REFRESH_TTL_HOURS` | `720` | Время жизни refresh-сессии (30 дней); продлевается при обновлении |
| `AUTH_SESSION_TTL_HOURS` | `720` | Устаревшее имя refresh-TTL; используется, только если `AUTH_REFRESH_TTL_HOURS` пуст |
| `AUTH_BCRYPT_COST` | `12` | Стоимость bcrypt (4–15); в тестах используется 4 |
| `AUTH_ALLOW_REGISTRATION` | `true` | Разрешить самостоятельную регистрацию |
| `RATE_LIMIT_ENABLED` | `true` | Включить per-IP rate limits для auth и elevation |
| `RATE_LIMIT_AUTH_PER_MINUTE` | `20` | Лимит запросов register/login/refresh/OAuth start с одного IP в минуту; `0` отключает корзину |
| `RATE_LIMIT_ELEVATION_PER_MINUTE` | `120` | Лимит запросов `/elevation/batch` с одного IP в минуту; `0` отключает корзину |
| `TRUSTED_PROXIES` | пусто | CIDR/IP reverse proxy через запятую. Пусто — `X-Forwarded-For` не используется, поэтому клиент не может подделать IP и обойти лимит |

Лимиты хранятся в памяти процесса. При запуске нескольких реплик бэкенда счётчики не разделяются — для горизонтального масштабирования их нужно вынести в общий store (например, Redis).
| `OAUTH_FRONTEND_URL` | первый `CORS_ORIGINS` | Куда редиректить после OAuth (`/#oauth_refresh_token=...`) |
| `OAUTH_REDIRECT_BASE_URL` | `http://localhost:8080` | Публичный базовый URL API для callback-URL провайдеров |
| `OAUTH_GOOGLE_CLIENT_ID` / `OAUTH_GOOGLE_CLIENT_SECRET` | пусто | Включают Google OAuth, если заданы оба |
| `OAUTH_GITHUB_CLIENT_ID` / `OAUTH_GITHUB_CLIENT_SECRET` | пусто | Включают GitHub OAuth, если заданы оба |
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
make app-up            # или: podman compose up -d --build
```

Отдельные сервисы:

```bash
make backend-up        # postgres + backend
make frontend-up       # только frontend (--no-deps)
```

Напрямую через Compose:

```bash
podman compose up -d --build postgres backend
podman compose up -d --no-deps frontend
```

У каждого сервиса свой `Dockerfile`: `backend/Dockerfile` и `frontend/Dockerfile`. В dev-режиме используются стадии `dev`, в релизе — `--target production`.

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
- OAuth-callback должен быть доступен снаружи по HTTPS. Укажи `OAUTH_REDIRECT_BASE_URL` и зарегистрируй в провайдере точный URL `.../api/v1/auth/oauth/{google|github}/callback`. В production state-cookie выставляется с `Secure`.
