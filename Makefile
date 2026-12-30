.PHONY: notifications-reset help install build build-images lint up down ps logs docs swagger test test-all test-kyc test-items test-notifications test-notifications-naive test-observability test-switch-mock test-switch-real test-resilience test-api test-pokeapi test-purchase-retry test-e2e db-seed db-migrate db-status db-adopt db-reset fresh observe

# Container engine: Docker (Docker Desktop on Windows). Compose runs through the `docker compose` plugin.
COMPOSE ?= docker compose

# Call npm.cmd, not `npm`: GNU make (msys) finds the extensionless `npm` bash script first, and its shebang
# launches WSL bash ("execvpe(/bin/bash) failed"). npm.cmd is the real Windows launcher.
ifeq ($(OS),Windows_NT)
NPM ?= npm.cmd
else
NPM ?= npm
endif
.PHONY: report allure test-payment test-network test-shipping test-ui


help: ## Show available local-lab commands (db-reset deletes local data)
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "%-20s %s\n", $$1, $$2}'
	@printf '%-20s %s\n' 'allure report' 'Generate if needed and open Allure' 'allure generate' 'Generate Allure without opening a browser'

install: ## Install pinned Node.js dependencies from package-lock.json
	$(NPM) ci

build: ## Compile every backend TypeScript service (not the web app)
	$(NPM) run build

lint: ## Type-check everything and run ESLint on services, tests and the web app (same as CI)
	$(NPM) run typecheck
	$(NPM) run lint:services
	$(NPM) run lint:web

# Images are built with `docker build` before compose starts them, so `up` only starts containers.
# Tags match what compose expects. Docker Compose names a built image <project>-<service>:latest (project = pokemart).
# The project is COMPOSE_PROJECT_NAME when set (use that, not `-p`, so the image names follow).
IMAGE_PREFIX ?= $(or $(COMPOSE_PROJECT_NAME),pokemart)-

build-images: ## Build every service image with docker
	docker build -t $(IMAGE_PREFIX)liquibase:latest database/liquibase
	docker build -f apps/pokemart-api/Dockerfile -t $(IMAGE_PREFIX)pokemart-api:latest -t $(IMAGE_PREFIX)shipping-worker:latest .
	docker build -f apps/payment-mock/Dockerfile -t $(IMAGE_PREFIX)payment-mock:latest .
	docker build -f apps/kyc-api/Dockerfile -t $(IMAGE_PREFIX)kyc-api:latest .
	docker build -f apps/bff/Dockerfile -t $(IMAGE_PREFIX)bff:latest .
	docker build -f apps/shipping-mock/Dockerfile -t $(IMAGE_PREFIX)shipping-mock:latest .
	docker build -f apps/notification-service/Dockerfile -t $(IMAGE_PREFIX)notification-service:latest .
	docker build -f apps/notification-provider-mock/Dockerfile -t $(IMAGE_PREFIX)notification-provider-mock:latest .

# Readiness is polled through the BFF /ready endpoint (up to ~2 minutes), so `up` returns only when the stack can serve requests.
WAIT_READY = for i in $$(seq 1 60); do $(COMPOSE) exec -T bff curl -sf http://localhost:4001/ready && exit 0; sleep 2; done; echo "BFF did not become ready in time"; exit 1

# `up -d` keeps a running container even when its image was just rebuilt, so a code change (for example
# queries that match a new schema) would not take effect. Recreate the services built from this repo's code.
APP_SERVICES = pokemart-api shipping-worker bff payment-mock kyc-api shipping-mock notification-service notification-provider-mock

up: build-images ## Build images, start the core stack and wait for it to become ready
	$(COMPOSE) up -d --remove-orphans
	$(COMPOSE) up -d --no-deps --force-recreate $(APP_SERVICES)
	@$(WAIT_READY)

observe: build-images ## Build images, start everything plus Grafana, Loki and Prometheus (profile observability)
	$(COMPOSE) --profile observability up -d --remove-orphans
	@$(WAIT_READY)
	@echo ""
	@echo "Grafana: http://localhost:4300 (change with GRAFANA_HOST_PORT)"

# The observability profile is named explicitly so that `down` also stops Grafana, Loki and Prometheus.
PROFILES = --profile observability

down: ## Stop everything, including Grafana/Loki/Prometheus, without deleting volumes
	$(COMPOSE) $(PROFILES) down

fresh: ## DESTRUCTIVE: wipe all local data, then start everything clean (down -v + up)
	$(COMPOSE) $(PROFILES) down -v
	$(MAKE) up

ps: ## Show container status
	$(COMPOSE) ps

logs: ## Follow logs for the local core stack
	$(COMPOSE) logs -f

docs: ## Print the Scalar API reference URL (BFF, PokéMart, KYC, Payment, Shipping specs)
	@echo http://localhost:8081

swagger: docs ## Alias of `make docs` (Swagger UI was replaced by Scalar)

test: ## Run the configured Playwright suite
	$(NPM) test

# GNU Make treats the subcommand as a second goal.
ifneq ($(filter allure,$(MAKECMDGOALS)),)
ifneq ($(words $(filter report generate,$(MAKECMDGOALS))),1)
$(error Use make allure report or make allure generate)
endif
allure:
	@:

report:
	@if ls tests/allure-results/*-result.json >/dev/null 2>&1; then \
		$(NPM) run allure:report || exit $$?; \
	elif [ ! -f tests/allure-report/index.html ]; then \
		echo "No Allure results yet. Run make test-payment QA_ALLURE=1, then make allure report."; exit 1; \
	fi
	$(NPM) run allure:open

.PHONY: generate
generate:
	$(NPM) run allure:report
else
report: ## Open the latest Playwright HTML report
	$(NPM) run test:report
endif

test-ui: ## Web UI tests (Playwright starts the web app if it is not running)
	$(NPM) run test:ui

test-payment: ## Run payment and recovery tests
	$(NPM) run test:payment

test-network: ## Start the test proxy and run network tests against the running lab
	$(COMPOSE) -f docker-compose.yml -f tests/compose.network.yml up -d toxiproxy
	$(NPM) run test:network

test-all: ## Lint, build, start the stack, run the whole Playwright suite, then always stop the stack
	$(MAKE) lint
	$(MAKE) up
	@$(NPM) test; status=$$?; $(MAKE) down; exit $$status

test-observability: ## Metrics tests; log and Grafana tests run only if `make observe` is up
	$(NPM) run test:observability

test-resilience: ## Kill pokemart-api, check the BFF answers 503, then start it again
	$(NPM) run test:resilience

test-switch-mock: ## Run the switch demo against WireMock
	$(NPM) run test:switch:mock

test-switch-real: ## Run the same switch demo against the real BFF
	$(NPM) run test:switch:real

test-api: ## Run API-validation tests against the real BFF
	$(NPM) run test:api

test-pokeapi: ## Run internal PokéMart API endpoint tests directly
	$(NPM) run test:pokeapi

test-purchase-retry: ## Verify purchase ID retries and duplicate detection
	$(NPM) run test:purchase-retry

test-e2e: ## Run real BFF-to-MySQL journeys
	$(NPM) run test:e2e

test-kyc: ## KYC levels, review status and verification form (one account per test case)
	$(NPM) run test:kyc

test-items: ## Item order history and item inventory (API and web UI)
	$(NPM) run test:items

# The real worker sweeps the same table as the workers the tests create, so it is stopped for the run and started
# again whatever the result.
test-shipping: ## Shipment tests with shipping-worker stopped, then started again
	$(COMPOSE) stop shipping-worker
	@$(NPM) run test:shipping; status=$$?; $(COMPOSE) start shipping-worker; exit $$status

test-notifications: ## Notification lab (RabbitMQ outbox, inbox, provider mock): API and web UI, hardened mode
	$(NPM) run test:notifications

# Runs the same suite against NOTIFY_MODE=naive. NOI-002..008 and NOI-013 are supposed to FAIL here: that is the lab. The stack is
# put back to hardened afterwards, whatever the result.
test-notifications-naive: ## Same suite with the naive consumer: NOI-002..008 and 013 must fail (lab demo), then hardened is restored
	$(COMPOSE) -f docker-compose.yml -f docker-compose.naive.yml up -d --no-deps --force-recreate notification-service
	@$(NPM) run test:notifications; status=$$?; $(COMPOSE) up -d --no-deps --force-recreate notification-service; exit $$status

db-seed: ## Confirm baseline data is present in the local lab
	$(COMPOSE) exec -T mysql sh -c 'mysql -u"$$MYSQL_USER" -p"$$MYSQL_PASSWORD" "$$MYSQL_DATABASE" -e "SELECT COUNT(*) AS catalog_records FROM listings;"'

notifications-reset: ## Empty every user's notification inbox and delivery attempts (the badge count accumulates across runs)
	$(COMPOSE) exec -T mysql sh -c 'mysql -u"$$MYSQL_USER" -p"$$MYSQL_PASSWORD" "$$MYSQL_DATABASE" -e "DELETE FROM notification_attempts; DELETE FROM notifications;"'

db-migrate: ## Apply pending Liquibase changesets (safe to repeat)
	$(COMPOSE) run --rm liquibase

db-status: ## Show which Liquibase changesets are applied or pending
	$(COMPOSE) run --rm liquibase status --verbose

db-adopt: ## One time, for a volume created before Liquibase: record the baseline as already applied
	$(COMPOSE) up -d --wait mysql
	$(COMPOSE) run --rm liquibase changelog-sync

db-reset: ## DESTRUCTIVE: recreate the local database volume and re-apply every changeset
	$(COMPOSE) down -v
	$(COMPOSE) up -d --wait mysql
	$(COMPOSE) run --rm liquibase
