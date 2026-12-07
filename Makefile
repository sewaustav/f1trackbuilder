.PHONY: help infra-up infra-status app-up backend-up frontend-up down clean ps logs logs-backend logs-frontend db-shell check check-backend check-frontend test-integration build bundle release-up release-down

COMPOSE ?= podman compose
CONTAINER ?= podman
VERSION ?= dev

help:
	@echo "Цели:"
	@echo "  make app-up          - весь стек: postgres + backend + frontend"
	@echo "  make backend-up      - postgres + backend"
	@echo "  make frontend-up     - только frontend (без backend и postgres)"
	@echo "  make infra-up        - только Postgres"
	@echo "  make infra-status    - статус контейнеров"
	@echo "  make release-up      - prebuilt-образы из GHCR (compose.release.yaml)"
	@echo "  make release-down    - остановить release-стек"
	@echo "  make check           - gofmt, vet, Go-тесты, typecheck, Vitest"
	@echo "  make test-integration - интеграционный тест PostgreSQL (нужен TEST_DATABASE_URL)"
	@echo "  make build           - собрать production-образы локально"
	@echo "  make bundle          - архив с release-compose и документацией"
	@echo "  make down            - остановить весь dev-стек"
	@echo "  make clean           - остановить и удалить volumes (БД будет очищена)"
	@echo "  make ps              - статус контейнеров"
	@echo "  make logs            - логи всех сервисов"
	@echo "  make db-shell        - psql внутри контейнера Postgres"

infra-up:
	$(COMPOSE) up -d postgres

infra-status: ps

app-up:
	$(COMPOSE) up -d --build

backend-up:
	$(COMPOSE) up -d --build postgres backend

frontend-up:
	$(COMPOSE) up -d --build --no-deps frontend

down:
	$(COMPOSE) down

clean:
	$(COMPOSE) down -v

ps:
	$(COMPOSE) ps

logs:
	$(COMPOSE) logs -f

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
	@cd backend && go test ./internal/repository/postgres -run TestAuthAndProjectsIntegration -v

build:
	$(CONTAINER) build -f backend/Dockerfile --target production -t f1trackbuilder-backend:$(VERSION) ./backend
	$(CONTAINER) build -f frontend/Dockerfile --target production -t f1trackbuilder-frontend:$(VERSION) ./frontend

bundle:
	tar -czf f1trackbuilder-$(VERSION).tar.gz compose.release.yaml .env.example README.md docs/RELEASE.md

release-up:
	$(COMPOSE) -f compose.release.yaml up -d --pull always

release-down:
	$(COMPOSE) -f compose.release.yaml down
