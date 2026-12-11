.PHONY: help install dev-db dev-backend dev-frontend test up down clean logs monitoring smoke k8s-up k8s-down k8s-images

help:            ## Show commands
	@grep -E '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  \033[36m%-14s\033[0m %s\n", $$1, $$2}'

install:         ## Install backend + frontend deps
	cd backend && npm install
	cd frontend && npm install

dev-db:          ## Start only Postgres (for local dev)
	docker compose up -d db

dev-backend:     ## Run API with hot reload on :4000
	cd backend && npm run dev

dev-frontend:    ## Run Vite dev server on :5173
	cd frontend && npm run dev

test:            ## Run backend tests + frontend build
	cd backend && npm test
	cd frontend && npm run build

up:              ## Build & run full stack in Docker (http://localhost:8080)
	docker compose up -d --build --wait

down:            ## Stop everything, KEEP the database data
	docker compose -f docker-compose.yml -f docker-compose.monitoring.yml down

clean:           ## Stop everything and DELETE the database data (fresh start)
	docker compose -f docker-compose.yml -f docker-compose.monitoring.yml down -v

logs:            ## Tail container logs
	docker compose logs -f

monitoring:      ## Stack + Prometheus (:9090) + Grafana (:3000, admin/admin)
	docker compose -f docker-compose.yml -f docker-compose.monitoring.yml up -d --build

smoke:           ## Smoke test the running stack
	./scripts/smoke-test.sh http://localhost:8080

k8s-images:      ## Build images inside minikube
	minikube image build -t devops-backend:local backend
	minikube image build -t devops-frontend:local frontend

k8s-up:          ## Deploy to current kube context
	kubectl apply -k k8s/base
	kubectl -n devops-app rollout status deploy/backend --timeout=180s

k8s-down:        ## Remove from cluster
	kubectl delete -k k8s/base
