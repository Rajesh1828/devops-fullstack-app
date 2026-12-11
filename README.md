# DevOps Full-Stack Practice Project

A small **Task Board** app used to practice the full DevOps lifecycle.

```
Browser ──► Frontend (React + Vite, served by nginx :8080)
                 │  /api/*
                 ▼
            Backend (Node.js + Express + TypeScript :4000)
                 │  /health  /ready  /metrics
                 ▼
            PostgreSQL 17 (:5432)
```

| Layer            | Tech                                    | Location                          |
|------------------|-----------------------------------------|-----------------------------------|
| Frontend         | React 19, Vite, TypeScript, nginx       | `frontend/`                       |
| Backend          | Express 5, `pg`, prom-client, Vitest    | `backend/`                        |
| Database         | PostgreSQL 17                           | `docker-compose.yml`, `k8s/base/02-*` |
| Containers       | Multi-stage Dockerfiles, non-root users | `*/Dockerfile`                    |
| Local orchestration | Docker Compose with healthchecks     | `docker-compose.yml`              |
| Monitoring       | Prometheus + Grafana                    | `monitoring/`, `docker-compose.monitoring.yml` |
| Kubernetes       | Deployments, StatefulSet, HPA, Ingress, Kustomize | `k8s/`                  |
| CI/CD            | GitHub Actions                          | `.github/workflows/`              |

Run `make help` to list every shortcut.

---

## API

| Method | Path              | Purpose                                   |
|--------|-------------------|-------------------------------------------|
| GET    | `/health`         | Liveness (process is up)                  |
| GET    | `/ready`          | Readiness (database reachable)            |
| GET    | `/metrics`        | Prometheus metrics                        |
| GET    | `/api/tasks`      | List tasks                                |
| POST   | `/api/tasks`      | Create `{ "title": "..." }`               |
| PATCH  | `/api/tasks/:id`  | Update `{ "completed": true }`            |
| DELETE | `/api/tasks/:id`  | Delete                                    |

The `tasks` table is created automatically on backend startup.

---

## Practice path

### Stage 1: Run locally (no containers for the app)
Prereqs: Node 24+, Docker Desktop (just for Postgres).
```bash
make install
make dev-db          # Postgres in Docker on :5432
make dev-backend     # terminal 1 → http://localhost:4000/health
make dev-frontend    # terminal 2 → http://localhost:5173
make test            # unit tests + frontend build
```

### Stage 2: Docker & Docker Compose
```bash
make up              # builds both images, starts db → backend → frontend
open http://localhost:8080
make smoke           # end-to-end smoke test
make logs
make down            # stop (keeps your data)
make clean           # stop + DELETE the DB data (fresh start)
```
Things to try: `docker images` (compare image sizes with multi-stage builds), `docker compose ps`
(healthchecks), kill the db and watch `/ready` return 503.

### Stage 3: Monitoring
```bash
make monitoring
```
- Prometheus: http://localhost:9090 → query `rate(http_request_duration_seconds_count[1m])`
- Grafana: http://localhost:3000 (admin / admin). Prometheus is already set up as the data source. Build a dashboard yourself.

### Stage 4: Kubernetes (minikube / kind / Docker Desktop K8s)
```bash
minikube start
minikube addons enable ingress
minikube addons enable metrics-server   # needed for the HPA
make k8s-images                          # build images inside minikube
make k8s-up
kubectl -n devops-app get all
kubectl -n devops-app port-forward svc/frontend 8080:80   # → http://localhost:8080
```
Ingress option: add `<minikube ip> devops-app.local` to `/etc/hosts`, then open http://devops-app.local.

Things to try: `kubectl scale`, delete a pod and watch it come back, change the image tag and
watch the rolling update, `kubectl rollout undo`, load-test and watch the HPA scale.

### Stage 5: CI/CD to AWS EKS (GitHub Actions + Docker Hub)
`.github/workflows/cicd.yml`:
- **Pull request:** backend typecheck + tests → frontend build → Compose integration test.
- **Push to main:** the above → build & push images to Docker Hub (`srajesh18/devops-*`, tag = commit SHA)
  → Trivy scan → **manual approval** (`production` environment) → deploy `k8s/overlays/prod` to EKS
  → smoke test on the load balancer.

Kubernetes layout: `k8s/base/` (used by minikube) + `k8s/overlays/prod/` (EKS: ALB Ingress,
health-check paths, Docker Hub images). The cluster is defined in `eks/cluster.yaml`.
Full setup steps: `docs/DevOps-EKS-Guide.pdf`.

---

## Ideas to extend
- Helm chart for the app, and ArgoCD for GitOps deploys
- SonarQube stage in the pipeline
- Loki + Promtail for logs, and Alertmanager rules
- Separate dev/staging/prod with Kustomize overlays
- Ansible playbook that deploys the Compose stack to an EC2 VM
- Database migrations with a proper tool (node-pg-migrate / Flyway) run as a K8s Job
