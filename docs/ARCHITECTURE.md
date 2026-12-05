# Архитектура и API

## 1. Общая схема

```
Браузер (React + Vite + TS)
├── MapLibre GL JS           — карта, спутник, тайлы
├── Editor state (Zustand)   — точки, сегменты, история undo/redo
├── Geometry/Elevation/Physics — чистые TS-модули (локальный расчёт)
└── API client               — проекты, высоты

Go (Gin)
├── config     — чтение env
├── handlers   — HTTP-слой (health, projects, elevation)
├── service    — бизнес-логика, валидация JSON проекта
├── store      — PostgreSQL (pgx), JSONB проектов + кэш высот
└── elevation  — запрос DEM-тайлов, декодирование, кэш

PostgreSQL 16
├── projects(id, name, data jsonb, created_at, updated_at)
└── elevation_cache(tile_key, provider, payload bytea, fetched_at)
```

## 2. Почему так

- **Расчёт на клиенте**: мгновенный отклик при перетаскивании точек и правке профилей, нет сетевой задержки. Модули чистые — их же можно позже перенести на Go 1-в-1.
- **Go-прокс для высот**: не светим ключи провайдеров, кэшируем тайлы, ограничиваем частоту запросов, даём стабильный API для фронта.
- **PostgreSQL JSONB**: схема проекта ещё меняется; JSONB allows итерироваться без миграций. Индексируем `id`, `updated_at`.

## 3. API (планируемый)

| Метод | Путь | Назначение |
|---|---|---|
| `GET` | `/api/v1/health` | Проверка бэка и БД |
| `POST` | `/api/v1/projects` | Создать проект |
| `GET` | `/api/v1/projects/{id}` | Загрузить проект |
| `PUT` | `/api/v1/projects/{id}` | Обновить проект |
| `DELETE` | `/api/v1/projects/{id}` | Удалить проект |
| `GET` | `/api/v1/projects` | Список проектов (позже с пагинацией) |
| `POST` | `/api/v1/elevation/batch` | Массив координат → массив высот (батч) |

`POST /elevation/batch` пример:

```json
{
  "provider": "terrarium",
  "points": [{ "lat": 55.7539, "lon": 37.6208 }, { "lat": 55.7540, "lon": 37.6210 }]
}
```

Ответ:

```json
{ "elevations": [128.4, 129.1], "provider": "terrarium", "cached": 1 }
```

## 4. Схема БД (черновик)

```sql
CREATE TABLE projects (
    id          UUID PRIMARY KEY,
    name        TEXT NOT NULL DEFAULT 'Untitled',
    data        JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_updated_at ON projects (updated_at DESC);

CREATE TABLE schema_migrations (
    name        TEXT PRIMARY KEY,
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE elevation_cache (
    tile_key    TEXT PRIMARY KEY,
    provider    TEXT NOT NULL,
    payload     BYTEA NOT NULL,
    fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## 5. Фронт: модули

- `src/map/` — инициализация MapLibre, слои, спутник. `style.ts` задаёт растровые источники, лимит `z19` и glyphs для подписей; `MapView.tsx` строит реальное полотно, оверлеи уклона/бэнкинга, отдельные линии старта/финиша и метки, speed-colored racing line (палитра из `src/utils/speedColors.ts`), а также слои поребриков, зон вылета, сооружений (мосты/тоннели), пит-лейна и лимитатора. Там же логика инструментов `K`/`O`/`T` (общий two-click превью-драфт), `S`/`G`, `L`/`M`, выделение секций и fallback спутника только после повторных ошибок при `z≥18.5`.
- `src/editor/` — инструменты (`draw`, `close`, `select`, `insert`, `delete`, `nudge`, `reopen`, `start`, `finish`, `kerb`, `runoff`, `structure`, `pit`, `pitLimit`), hotkeys, история, сэмплер рельефа; `useProjectPersistence.ts` восстанавливает текущий проект и делает debounced-автосохранение.
- `src/model/` — типы проекта (`KerbSection`, `RunOffSection`, `TrackStructure`, `PitLane`, `RacingLineSettings` и их `*_SPECS`/`*_TYPES`), лимиты и значения по умолчанию; валидация схемы (Zod — позже).
- `src/geometry/` — сплайн, сэмплинг, геодезия, длина; `trackShape.ts` (полигон реальной ширины, старт/финиш, маркеры, шевроны, сечения, `buildKerbs`, `buildRunoffs`, `buildStructures`); `pitLane.ts` (полилиния пит-лейна, лимитатор, ближайшая точка).
- `src/analysis/` — профиль высот/бэнкинга (с учётом сооружений), сэмплы рельефа, кривизна, `kerbs.ts` + `runoffs.ts` (допуски по сторонам), `structures.ts` (вертикальные смещения), `racing.ts` (minimum-curvature солвер, режимы, seed, сглаживание и ограничение поперечного смещения), аэродинамический speed solver (сцепление + прижимная сила, мощность/сопротивление, уклоны и бэнкинг), производная телеметрия (`longAccelMS2`, `throttle`, `brake` из готового профиля скорости без изменения физики), повороты от `startS`, `validation.ts` (самопересечения/покрытие), `homologation.ts` (предварительный FIA-чекер).
- `src/export/` — расширяемый реестр форматов, GeoJSON-экспорт и `import.ts` (валидация/нормализация полного проекта, восстановление из `f1tb.project` и fallback по геометрии).
- `src/persistence/` — локальные сохранения проектов в `localStorage` (`current` + до 8 именованных копий), список/загрузка/удаление.
- `src/components/` — панель инструментов (продвинутые меню типов), свойства (старт/финиш, поребрики, вылеты, сооружения, пит-лейн, проверки, FIA, импорт/локальные копии), SVG-профили с режимом/пересчётом линии, `TelemetryPanel.tsx` (подробный график скорости/газа/тормоза, hover и brush-zoom), список поворотов, статус-бар, шапка с экспортом и переключателем точек, легенда карты.
- `src/utils/` — форматирование и общая палитра скорости `speedColors.ts` для карты, легенды и телеметрии.
- `src/api/` — клиент Gin API.
- `src/app/` — layout, UI-состояние (сворачиваемые панели, `telemetryOpen`, `kerbType`, `runoffType`, `structureKind`, localStorage), горячие клавиши.

## 6. Бэк: слои

- `cmd/api/main.go` — точка входа, запуск HTTP-сервера, graceful shutdown.
- `internal/config` — env → struct, проверка обязательных переменных.
- `internal/handler` — Gin-хендлеры, DTO, коды ответов. HTTP-слой зависит от интерфейсов `ProjectStore` и `ElevationProvider`, поэтому тестируется без живой БД.
- `internal/service` — правила домена, валидация проекта перед записью.
- `internal/store` — pgx-пул, SQL, миграции.
- `internal/elevation` — HTTP-клиент DEM, декодер Terrarium, кэш в БД.

## 7. Инфраструктура

- `podman compose` поднимает: `postgres` (всегда), `backend` и `frontend` (профиль `app`).
- Dev-фронт работает через Vite с volume-монтированием; production-образ собирается multi-stage (`vite build` → nginx).
- `compose.release.yaml` использует готовые multi-arch образы из GHCR и не требует сборки исходников.
- Образ бэка собирается multi-stage из `infra/Containerfile`; финальный образ на Alpine, без CGO.
- Порты по умолчанию: API `8080`, Vite/nginx `5173`, Postgres `5432` — переопределяются через `.env`.
- Volumes: `pgdata` (БД), `frontend_node_modules` (зависимости dev-фронта).

## 8. CI/CD и поставка

- `.github/workflows/ci.yml`: `gofmt`, `go vet`, Go-тесты, typecheck, Vitest, production build, Docker-сборки, проверка `compose.release.yaml`.
- Go-тесты store запускаются с сервисным PostgreSQL через `TEST_DATABASE_URL`; handler-тесты используют fake `ProjectStore`.
- `.github/workflows/release.yml` на тег `v*` публикует multi-arch образы в GHCR и формирует GitHub Release.
- В релиз входят: compose-архив, собранный frontend `dist`, бинарники бэкенда для `linux/amd64` и `linux/arm64`.
- `docs/RELEASE.md` описывает запуск, версионирование и ограничения `VITE_API_BASE_URL`.

## 9. Решения/допущения

1. Terrarium DEM как источник высот по умолчанию; провайдер меняется через env.
2. Esri World Imagery как спутник по умолчанию (нужна атрибуция); заменяется через env.
3. Базовый слой карты — растровые тайлы OpenStreetMap (без ключа), спутник — Esri World Imagery; источник спутника меняется через env.
4. Спутник Esri имеет нативные тайлы до `z19`; зум карты ограничен `19`. Одиночные ошибки тайлов игнорируются, а fallback на схему с уведомлением срабатывает только после нескольких ошибок подряд при `z≥18.5`, чтобы спутник не сбрасывался на среднем зуме. Mapbox не используется (токен/биллинг/проприетарная библиотека).
5. Авторизация не в MVP; API без auth, но CORS ограничен origin'ом фронта.
6. Point-to-point заложен в модель (`closed: false`, отдельные `startS`/`finishS`), UI-режим — позже.
7. Сворачиваемые панели хранят состояние в `localStorage`; `ResizeObserver` вызывает `map.resize()` после изменения layout.
8. Мосты и тоннели — диапазоны по осевой дистанции с плавным вертикальным смещением; это позволяет пересекать трассу с самой собой без 3D-меша и остаётся совместимым с 2D-профилем.
9. Экспорт и FIA-омологация вынесены в отдельные модули (`src/export`, `src/analysis/homologation.ts`) с реестром форматов/проверок, чтобы расширять их без изменения редактора.
10. GeoJSON-экспорт самодостаточен: полный проект дублируется в `f1tb.project`, поэтому импорт не зависит от разбора производных слоёв. Локальные сохранения и автосохранение — в `localStorage`, без сервера; синхронизация с проектами API — следующий шаг.
