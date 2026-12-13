# Архитектура и API

## 1. Общая схема

```
Браузер (React + Vite + TS)
├── MapLibre GL JS           — карта, спутник, тайлы
├── Editor state (Zustand)   — точки, сегменты, история undo/redo
├── Geometry/Elevation/Physics — чистые TS-модули (локальный расчёт)
└── API client               — проекты, высоты

Go (Gin)
├── server         — сборка зависимостей и lifecycle HTTP-сервера
├── transport/httpapi — HTTP-слой: DTO, headers, status codes
├── service        — auth, projects, elevation: use-case’ы и правила
├── repository     — интерфейсы хранения; postgres/ и memory/
├── postgres       — подключение к БД и миграции (не репозиторий)
├── auth           — bcrypt, opaque-токены, OAuth2-провайдеры
└── elevation      — DEM-клиент и декодер (внешний провайдер)

PostgreSQL 16
├── users / user_identities / sessions
├── projects (owner_id, revision, visibility, data jsonb)
├── project_members / project_events
└── elevation_cache(tile_key, provider, payload bytea, fetched_at)
```

## 2. Почему так

- **Расчёт на клиенте**: мгновенный отклик при перетаскивании точек и правке профилей, нет сетевой задержки. Модули чистые — их же можно позже перенести на Go 1-в-1.
- **Go-прокс для высот**: не светим ключи провайдеров, кэшируем тайлы, ограничиваем частоту запросов, даём стабильный API для фронта.
- **PostgreSQL JSONB**: схема проекта ещё меняется; JSONB allows итерироваться без миграций. Индексируем `id`, `updated_at`.

## 3. API (реализовано)

Все `/api/v1/projects/*` требуют `Authorization: Bearer <access token>`. Пользователь видит только свои проекты и проекты, где он участник (`project_members`).

| Метод | Путь | Назначение |
|---|---|---|
| `GET` | `/api/v1/health` | Проверка бэка и БД |
| `POST` | `/api/v1/auth/register` | Регистрация по email/паролю → access + refresh |
| `POST` | `/api/v1/auth/login` | Вход по email/паролю → access + refresh |
| `POST` | `/api/v1/auth/refresh` | Обменять refresh-токен на новый access |
| `POST` | `/api/v1/auth/logout` | Удалить сессию (refresh в теле или access в `Authorization`) |
| `GET` | `/api/v1/auth/me` | Текущий пользователь |
| `GET` | `/api/v1/auth/oauth/providers` | Список включённых OAuth-провайдеров |
| `GET` | `/api/v1/auth/oauth/{provider}/start` | Начать OAuth2 authorization-code flow |
| `GET` | `/api/v1/auth/oauth/{provider}/callback` | Callback: обмен кода, привязка identity, сессия |
| `POST` | `/api/v1/projects` | Создать проект (owner = текущий пользователь) |
| `GET` | `/api/v1/projects/{id}` | Загрузить проект + `ETag: "<revision>"` |
| `PUT` | `/api/v1/projects/{id}` | Создать/обновить с `If-Match` |
| `DELETE` | `/api/v1/projects/{id}` | Удалить с `If-Match` (только owner) |
| `GET` | `/api/v1/projects?limit=&offset=` | Список summary-проектов + `total` |
| `POST` | `/api/v1/elevation/batch` | Массив координат → массив высот (батч) |

### Модель конкурентности

- `revision` увеличивается на каждом `PUT`.
- `If-Match: "0"` — создать, если проекта ещё нет; при существующем вернуть `409`.
- `If-Match: "<n>"` — обновить/удалить только ревизию `n`; иначе `409` с `current`.
- Без `If-Match` обновление существующего проекта возвращает `428 Precondition Required`.
- Ответы `GET`/`PUT` содержат `ETag: "<revision>"`.
- `data.schemaVersion` проверяется на сервере; старые клиенты без поля считаются версией `1`.
- Проектный payload (`data`, GeoJSON-контейнер `f1tb.project`) может нести опциональные редакторные секции: `barriers` (барьеры-линии с абсолютными координатами `points`; типы `tire` — шины, `wall` — бетонная стена, `tecpro` — модульный барьер; минимум две точки, цепочка продолжается кликами до завершения, точки не на полотне), `trackside` (инфраструктура: все объекты, включая `stand`/`generalAdmission` с `capacity`, задаются полигоном `points` минимум из трёх вершин без лимита в 8 точек) и `corners` (ручная разметка поворотов: `lat`/`lon`, строка `number` и необязательное `name`; используется для приведения нумерации к реальной конфигурации автодрома). Секции опциональны и добавляются без миграций и bump'а `schemaVersion`; бэкенд валидирует `corners` (непустые `id`/`number`, координаты в допустимых пределах), а старые `s`-позиции и точечные форматы барьеров/инфраструктуры при импорте отбрасываются. В интерфейсе ручные маркеры заменяют список автоопределения в свойствах, счётчиках и телеметрии; автоопределение остаётся сворачиваемым справочником.

### Сессии и OAuth

- Пароли хранятся как bcrypt-хеши в `user_identities` (`provider = 'password'`).
- Пара токенов: короткий access (по умолчанию 1 час) для `Authorization: Bearer` и долгоживущий refresh (по умолчанию 30 дней) для `POST /auth/refresh`. Оба — случайные opaque-значения; в БД лежат только их SHA-256.
- Refresh-сессия продлевается при каждом обновлении (sliding TTL), поэтому активный клиент не разлогинивается. Access-токен при refresh ротируется, refresh-токен остаётся стабильным.
- Frontend хранит refresh-токен в `localStorage`, access — только в памяти. При загрузке страницы и при `401` клиент автоматически обменивает refresh на новый access; параллельные `401` используют один запрос.
- OAuth2-провайдеры (Google, GitHub) регистрируются только при наличии `*_CLIENT_ID`/`*_CLIENT_SECRET`; callback обменивает код на access token провайдера, читает профиль, привязывает `(provider, subject)` к существующему пользователю по email или создаёт нового.
- Frontend получает OAuth refresh-токен через URL-fragment (`/#oauth_refresh_token=...`), который не уходит на сервер; API-клиенты могут запросить полную пару через `?redirect=0`.
- `project_members` (`owner`/`editor`/`viewer`) и append-only `project_events` — база для совместного редактирования и будущих гонок; сейчас используется владение и проверка ролей.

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

## 4. Схема БД

```sql
CREATE TABLE users (
    id           UUID PRIMARY KEY,
    email        TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idx_users_email_lower ON users (lower(email));

CREATE TABLE user_identities (
    id               UUID PRIMARY KEY,
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider         TEXT NOT NULL,
    provider_subject TEXT NOT NULL,
    email            TEXT,
    secret_hash      TEXT,          -- только для provider = 'password'
    UNIQUE (provider, provider_subject)
);

CREATE TABLE sessions (
    refresh_token_hash TEXT PRIMARY KEY,  -- SHA-256 refresh-токена
    access_token_hash  TEXT UNIQUE,       -- SHA-256 текущего access-токена
    user_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_expires_at TIMESTAMPTZ NOT NULL,
    access_expires_at  TIMESTAMPTZ,
    last_seen_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE projects (
    id             UUID PRIMARY KEY,
    owner_id       UUID REFERENCES users(id) ON DELETE CASCADE,
    name           TEXT NOT NULL DEFAULT 'Untitled',
    data           JSONB NOT NULL,
    revision       INTEGER NOT NULL DEFAULT 1,
    schema_version INTEGER NOT NULL DEFAULT 1,
    visibility     TEXT NOT NULL DEFAULT 'private',
    slug           TEXT,
    published_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE project_members (
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    user_id    UUID REFERENCES users(id) ON DELETE CASCADE,
    role       TEXT NOT NULL DEFAULT 'editor',
    PRIMARY KEY (project_id, user_id)
);

CREATE TABLE project_events (
    id         BIGSERIAL PRIMARY KEY,
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    actor_id   UUID REFERENCES users(id) ON DELETE SET NULL,
    revision   INTEGER NOT NULL,
    kind       TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE elevation_cache (
    tile_key    TEXT PRIMARY KEY,
    provider    TEXT NOT NULL,
    payload     BYTEA NOT NULL,
    fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Миграции встроены в бинарник (`backend/internal/postgres/migrations/*.sql`) и применяются последовательно с записью в `schema_migrations`.

## 5. Фронт: модули

- `src/map/` — инициализация MapLibre, слои, спутник. `style.ts` задаёт растровые источники, лимит `z19` и glyphs для подписей; `MapView.tsx` строит реальное полотно, оверлеи уклона/бэнкинга, отдельные линии старта/финиша и метки, speed-colored racing line (палитра из `src/utils/speedColors.ts`), а также слои поребриков, зон вылета, сооружений (мосты/тоннели с разной штриховкой контура и подписями), пит-лейна и лимитатора. Там же логика инструментов `K`/`O`/`T` (общий two-click превью-драфт), `S`/`G`, `L`/`M`, выделение секций и fallback спутника только после повторных ошибок при `z≥18.5`.
- `src/editor/` — инструменты (`draw`, `close`, `select`, `insert`, `delete`, `nudge`, `reopen`, `start`, `finish`, `kerb`, `runoff`, `structure`, `pit`, `pitLimit`), hotkeys, история, сэмплер рельефа; `useProjectPersistence.ts` восстанавливает текущий проект (включая признак несохранённых правок) и делает debounced-автосохранение, `useAutoSync.ts` — опциональную фоновую отправку в API. Оба хука используют общий детектор `projectContent.ts`, чтобы ни одна сохраняемая секция (включая `corners`) не выпадала из отслеживания изменений.
- `src/model/` — типы проекта (`KerbSection`, `RunOffSection`, `TrackStructure`, `PitLane`, `RacingLineSettings` и их `*_SPECS`/`*_TYPES`), лимиты и значения по умолчанию; `schema.ts` описывает persisted-формат Zod-схемами (координаты, перечисления, диапазоны, необязательные секции) и проверяет итоговый `TrackProject` перед отдачей в редактор/API. Связные правила (дедупликация id, смежность сегментов, замкнутость) остаются в `export/import.ts`.
- `src/geometry/` — сплайн, сэмплинг, геодезия, длина; `trackShape.ts` (полигон реальной ширины, старт/финиш, маркеры, шевроны, сечения, `buildKerbs`, `buildRunoffs`, `buildStructures`); `pitLane.ts` (полилиния пит-лейна, лимитатор, ближайшая точка).
- `src/analysis/` — профиль высот/бэнкинга (с учётом сооружений), сэмплы рельефа, кривизна, `kerbs.ts` + `runoffs.ts` (допуски по сторонам), `structures.ts` (вертикальные смещения), `racing.ts` (minimum-curvature солвер, режимы, seed, сглаживание и ограничение поперечного смещения; кривизна для speed solver измеряется по окну до ~55 м или ~90° поворота с остановкой роста окна на перегибах (сторона прекращает расширяться, как только расширение уменьшило бы суммарный поворот), чтобы редкие контрольные точки не превращались в мнимые шпильки, а S-изломы не усреднялись в быстрые свиперы; lap-телеметрия отдаётся повёрнутой к стартовой линии (`lap*`-поля `TrackAnalysis`, абсолютные массивы профиля остаются выровненными со станциями для оверлеев карты)), аэродинамический speed solver (сцепление + прижимная сила, мощность/сопротивление, уклоны и бэнкинг), производная телеметрия (`longAccelMS2`, `throttle`, `brake` из готового профиля скорости без изменения физики), повороты от `startS`, `validation.ts` (самопересечения/покрытие), `homologation.ts` (предварительный FIA-чекер). В speed solver поперечная нагрузка учитывает бэнкинг, уклон и падение сцепления шин с ростом вертикальной нагрузки, а продольные возможности ограничены grip-кругом (на пределе поворота не остаётся запаса на разгон/торможение). `input.ts` собирает единый вход и reference-based signature, `analysisStore.ts` держит LRU-кэш и последний результат, `AnalysisEngine` считает анализ один раз на изменение проекта; `useTrackAnalysis` и экспорт читают общий результат. После первого синхронного расчёта обновления уходят в `analysis.worker.ts` с debounce и latest-wins, а при недоступности Worker солвер выполняется на main thread.
- `src/export/` — расширяемый реестр форматов, GeoJSON-экспорт и `import.ts` (валидация/нормализация полного проекта, восстановление из `f1tb.project` и fallback по геометрии).
- `src/persistence/` — локальные сохранения проектов в `localStorage` (`current` + до 8 именованных копий), список/загрузка/удаление.
- `src/components/` — панель инструментов (продвинутые меню типов), свойства (старт/финиш, поребрики, вылеты, сооружения, пит-лейн, проверки, FIA, импорт/локальные копии), SVG-профили с режимом/пересчётом линии, `TelemetryPanel.tsx` (подробный график скорости/газа/тормоза, hover и brush-zoom), список поворотов, статус-бар, шапка с экспортом и переключателем точек, легенда карты.
- `src/utils/` — форматирование и общая палитра скорости `speedColors.ts` для карты, легенды и телеметрии.
- `src/api/` — клиент Gin API.
- `src/app/` — layout, UI-состояние (сворачиваемые панели, `telemetryOpen`, `kerbType`, `runoffType`, `structureKind`, localStorage), горячие клавиши.

## 6. Бэк: слои

- `cmd/api/main.go` — минимальный bootstrap: config, подключение к БД, миграции, `server.New`, graceful shutdown.
- `internal/config` — env → struct, проверка обязательных переменных.
- `internal/server` — собирает репозитории, сервисы, OAuth-реестр и `http.Server`; наружу отдаёт `ListenAndServe`/`Shutdown`.
- `internal/transport/httpapi` — Gin-хендлеры, DTO, cookies, `If-Match`/ETag, лимит тела и маппинг доменных ошибок в HTTP. Не знает SQL и не вызывает репозитории.
- `internal/service/{auth,project,elevation}` — бизнес-логика: регистрация/логин/OAuth-linking, ревизии и права, лимиты батча высот. Возвращают типизированные `apperrors`.
- `internal/repository` — интерфейсы `Store`, `ProjectRepository`, `UserRepository`, `SessionRepository`, `ElevationCacheRepository`.
- `internal/repository/postgres` — SQL-реализация, `DB.WithTx(ctx, func(repository.Repos) error)` для транзакционных сценариев.
- `internal/repository/memory` — in-memory реализация для быстрых тестов сервисов и транспорта.
- `internal/postgres` — `Connect` и `Migrate`; не содержит бизнес-логики и не создаётся внутри репозитория.
- `internal/auth` — bcrypt, opaque-токены, state для OAuth, провайдеры Google/GitHub.
- `internal/elevation` — HTTP-клиент DEM, декодер Terrarium; кэш получает через `ElevationCacheRepository`.

Правило зависимостей: `transport → service → repository`; `postgres` и `server` — инфраструктура сборки. Транспорт не импортирует `repository/postgres`.

## 7. Инфраструктура

- `podman compose up -d --build` поднимает весь стек: `postgres`, `backend`, `frontend`. Сервисы можно запускать по отдельности (`up -d postgres`, `up -d postgres backend`, `up -d --no-deps frontend`) — без profiles.
- У каждого сервиса свой `Dockerfile`: `backend/Dockerfile` (stage `dev` для `go run`, stage `production` для бинарника) и `frontend/Dockerfile` (stage `dev` для Vite, stage `production` для `vite build` → nginx).
- `compose.release.yaml` использует готовые multi-arch образы из GHCR и не требует сборки исходников.
- Production-образ бэка собирается из `backend/Dockerfile` (`--target production`); финальный образ на Alpine, без CGO.
- Порты по умолчанию: API `8080`, Vite/nginx `5173`, Postgres `5432` — переопределяются через `.env`.
- Volumes: `pgdata` (БД), `frontend_node_modules` (зависимости dev-фронта).

## 8. CI/CD и поставка

- `.github/workflows/ci.yml`: `gofmt`, `go vet`, Go-тесты, typecheck, Vitest, production build, Docker-сборки, проверка `compose.release.yaml`.
- Интеграционные тесты репозитория запускаются с сервисным PostgreSQL через `TEST_DATABASE_URL`; тесты транспорта и сервисов используют `repository/memory`.
- `.github/workflows/release.yml` на тег `v*` публикует multi-arch образы в GHCR и формирует GitHub Release.
- В релиз входят: compose-архив, собранный frontend `dist`, бинарники бэкенда для `linux/amd64` и `linux/arm64`.
- `docs/RELEASE.md` описывает запуск, версионирование и ограничения `VITE_API_BASE_URL`.

## 9. Решения/допущения

1. Terrarium DEM как источник высот по умолчанию; провайдер меняется через env.
2. Esri World Imagery как спутник по умолчанию (нужна атрибуция); заменяется через env.
3. Базовый слой карты — растровые тайлы OpenStreetMap (без ключа), спутник — Esri World Imagery; источник спутника меняется через env.
4. Спутник Esri имеет нативные тайлы до `z19`; зум карты ограничен `19`. Одиночные ошибки тайлов игнорируются, а fallback на схему с уведомлением срабатывает только после нескольких ошибок подряд при `z≥18.5`, чтобы спутник не сбрасывался на среднем зуме. Mapbox не используется (токен/биллинг/проприетарная библиотека).
5. Авторизация обязательна для проектов: email/пароль (bcrypt) + opaque access/refresh-токены; OAuth2-провайдеры подключаются через env без изменения схемы. CORS по умолчанию разрешает `http://localhost:5173` и `http://127.0.0.1:5173`, чтобы редактор работал при открытии по любому из адресов.
6. Point-to-point заложен в модель (`closed: false`, отдельные `startS`/`finishS`), UI-режим — позже.
7. Сворачиваемые панели хранят состояние в `localStorage`; `ResizeObserver` вызывает `map.resize()` после изменения layout.
8. Мосты и тоннели — диапазоны по осевой дистанции с плавным вертикальным смещением; это позволяет пересекать трассу с самой собой без 3D-меша и остаётся совместимым с 2D-профилем.
9. Экспорт и FIA-омологация вынесены в отдельные модули (`src/export`, `src/analysis/homologation.ts`) с реестром форматов/проверок, чтобы расширять их без изменения редактора.
10. GeoJSON-экспорт самодостаточен: полный проект дублируется в `f1tb.project`, поэтому импорт не зависит от разбора производных слоёв. Локальные копии и автосохранение — в `localStorage`; облачное сохранение доступно после входа (`PUT /api/v1/projects/:id`), автосинхронизация опциональна и по умолчанию выключена. Локальная кнопка не выдаёт себя за серверную: при активной сессии она оставляет проект помеченным как несохранённый в облако.
