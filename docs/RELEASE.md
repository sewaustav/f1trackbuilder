# Релизы и поставка

## Что публикуется

При пуше тега `v*` workflow `.github/workflows/release.yml`:

1. прогоняет CI (Go-тесты, typecheck, Vitest, сборка фронта, Docker-сборки);
2. собирает multi-arch образы (`linux/amd64`, `linux/arm64`) и публикует их в GHCR:
   - `ghcr.io/sewaustav/f1trackbuilder-backend`
   - `ghcr.io/sewaustav/f1trackbuilder-frontend`
3. собирает артефакты GitHub Release:
   - `f1trackbuilder-<tag>.tar.gz` — `compose.release.yaml`, `.env.example`, README и этот документ;
   - `f1trackbuilder-frontend-<tag>.tar.gz` — собранный `dist`;
   - `f1tb-server-linux-amd64`, `f1tb-server-linux-arm64` — бинарники бэкенда.

Теги образов: точная версия (`0.2.0`), минорная (`0.2`) и `latest`.

> **Публичный доступ к образам.** Пакеты GHCR по умолчанию приватные. После первой публикации открой `Packages` репозитория → пакет → `Package settings` → `Change visibility` → `Public` для `f1trackbuilder-backend` и `f1trackbuilder-frontend`. Иначе `docker compose pull` у стороннего пользователя потребует авторизации в GHCR.


## Быстрый запуск готового пакета

Нужен Docker или Podman с Compose. Скачай `compose.release.yaml` и `.env.example` из GitHub Release (или используй файлы из репозитория):

```bash
cp .env.example .env
# поменяй POSTGRES_PASSWORD и при необходимости порты
docker compose -f compose.release.yaml pull
docker compose -f compose.release.yaml up -d
```

Открыть: http://localhost:5173  
API: http://localhost:8080/api/v1/health

С Podman команды те же, замени `docker compose` на `podman compose` или используй `make release-up`.

Остановка:

```bash
docker compose -f compose.release.yaml down
# с удалением данных БД:
docker compose -f compose.release.yaml down -v
```

## Версия образов

По умолчанию используется `latest`. Для фиксации версии:

```bash
F1TB_VERSION=0.2.0 docker compose -f compose.release.yaml up -d
```

или задай `F1TB_VERSION` в `.env`.

## Важно про `VITE_API_BASE_URL`

Vite вшивает API URL на этапе сборки фронтенда, а не читает его в рантайме. Образ из GHCR по умолчанию собран с `http://localhost:8080` и подходит для запуска на локальной машине.

Для удалённого сервера задай repository variable `VITE_API_BASE_URL` в GitHub (`Settings → Secrets and variables → Actions → Variables`) и пересобери релиз. Например:

```text
VITE_API_BASE_URL=https://f1tb.example.com/api
```

После этого frontend-образ будет ходить по указанному адресу. Не забудь добавить origin фронта в `CORS_ORIGINS` бэкенда.

## Локальная проверка

```bash
make check
```

Запускает `gofmt`, `go vet`, Go-тесты, `tsc`, Vitest.

Интеграционный тест store с реальным PostgreSQL:

```bash
make infra-up
TEST_DATABASE_URL='postgres://f1tb:change-me@localhost:55432/f1trackbuilder?sslmode=disable' make test-integration
```

```bash
make build VERSION=dev
```

Собирает production-образы локально:

```bash
docker build -f backend/Containerfile --target production -t f1trackbuilder-backend:dev ./backend
docker build -f frontend/Containerfile --target production -t f1trackbuilder-frontend:dev ./frontend
```

## Как выпустить версию

```bash
git tag v0.2.0
git push origin v0.2.0
```

После успешного workflow проверь:

- пакет `ghcr.io/sewaustav/f1trackbuilder-backend:0.2.0`;
- пакет `ghcr.io/sewaustav/f1trackbuilder-frontend:0.2.0`;
- GitHub Release с compose-архивом и бинарниками.
