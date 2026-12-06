.PHONY: help infra-up infra-status app-up down clean ps logs logs-backend logs-frontend db-shell check-env check check-backend check-frontend test-integration build bundle release-up release-down

COMPOSE ?= podman compose
CONTAINER ?= podman
VERSION ?= dev

help:
	@echo "Цели:"
	@echo "  make infra-up       - поднять только Postgres"
	@echo "  make infra-status   - статус контейнеров"
	@echo "  make app-up         - поднять Postgres + backend + frontend (profile app)"
	@echo "  make release-up     - запустить prebuilt-образы из GHCR (compose.release.yaml)"
	@echo "  make release-down   - остановить release-стек"
	@echo "  make check          - форматирование, vet, Go-тесты, typecheck, Vitest"
	@echo "  make test-integration - Go-тест store (нужен TEST_DATABASE_URL)"
	@echo "  make build          - собрать production-образы локально"
	@echo "  make bundle         - собрать архив с release-compose и документацией"
	@echo "  make down           - остановить все сервисы"
	@echo "  make clean          - остановить и удалить volumes (БД будет очищена)"
	@echo "  make ps             - статус контейнеров"
	@echo "  make logs           - логи всех сервисов"
	@echo "  make db-shell       - psql внутри контейнера Postgres"

check-env:
	@test -f .env || (echo "Нет .env. Выполни: cp .env.example .env" && exit 1)

infra-up: check-env
	$(COMPOSE) up -d postgres

infra-status: ps

app-up: check-env
	$(COMPOSE) --profile app up --build -d

down:
	$(COMPOSE) --profile app down

clean:
	$(COMPOSE) --profile app down -v

ps:
	$(COMPOSE) --profile app ps

logs:
	$(COMPOSE) --profile app logs -f

logs-backend:
	$(COMPOSE) logs -f backend

logs-frontend:
	$(COMPOSE) logs -f frontend

db-shell:
	$(COMPOSE) exec postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

check-backend:
	@cd backend && test -z "$$(gofmt -l .)" || (echo "gofmt required" && exit 1)
	@cd backend && go vet ./...
	@cd backend && go test ./...

check-frontend:
	@cd frontend && npm run typecheck
	@cd frontend && npm test

check: check-backend check-frontend

test-integration:
	@test -n "$$TEST_DATABASE_URL" || (echo "Нужен TEST_DATABASE_URL, например postgres://f1tb:change-me@localhost:55432/f1trackbuilder?sslmode=disable" && exit 1)
	@cd backend && go test ./internal/store -run TestAuthAndProjectsIntegration -v

build:
	$(CONTAINER) build -f infra/Containerfile -t f1trackbuilder-backend:$(VERSION) .
	$(CONTAINER) build -f frontend/Dockerfile -t f1trackbuilder-frontend:$(VERSION) .

bundle:
	tar -czf f1trackbuilder-$(VERSION).tar.gz compose.release.yaml .env.example README.md docs/RELEASE.md

release-up:
	$(COMPOSE) -f compose.release.yaml up -d --pull always

release-down:
	$(COMPOSE) -f compose.release.yaml down

