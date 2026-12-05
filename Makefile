.PHONY: help infra-up infra-status app-up down clean ps logs logs-backend logs-frontend db-shell check-env

COMPOSE ?= podman compose

help:
	@echo "Цели:"
	@echo "  make infra-up       - поднять только Postgres"
	@echo "  make infra-status   - статус контейнеров"
	@echo "  make app-up         - поднять Postgres + backend + frontend (profile app)"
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
