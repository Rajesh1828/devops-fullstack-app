<div class="cover">

# DevOps Full-Stack Project
## From Your Laptop to Production on AWS EKS

<p class="subtitle">React + Vite · Node.js/Express · PostgreSQL · Docker · Kubernetes · AWS EKS<br>
CI/CD with GitHub Actions <b>or</b> AWS CodePipeline + CodeBuild<br>
Images in Amazon ECR <b>or</b> Docker Hub<br>
Monitoring with AWS CloudWatch <b>or</b> Prometheus + Grafana + Loki</p>

<p class="subtitle">A step-by-step guide in plain English: what to do, why, and the exact commands and code.</p>

</div>

<div class="pb"></div>

## How to use this guide

This guide has **2 parts**:

| Part | What you learn | Costs money? |
|---|---|---|
| **Part 1: Project setup** | Run the project on your laptop: locally, in Docker, in local Kubernetes | No, it's free |
| **Part 2: Production on AWS EKS** | Deploy to AWS, automate with a CI/CD pipeline, monitor it | **Yes**, about $7–9 per day while running |

In Part 2 you **choose** one option for each of 3 things:

| Decision | Option A | Option B |
|---|---|---|
| **CI/CD pipeline** | GitHub Actions | AWS native: CodePipeline + CodeBuild |
| **Image registry** | Amazon ECR | Docker Hub |
| **Monitoring** | AWS native: CloudWatch Container Insights | Open source: Prometheus + Grafana + Loki |

All the other steps are the **same** whatever you choose. Each section says clearly when something applies only to one option.

**Conventions in this guide**

- Commands run in a terminal on your Mac, from the project folder `devops-fullstack-app/`, unless it says otherwise.
- Your own values are already filled in. Anything still in `<ANGLE_BRACKETS>` (for example `<YOUR_EMAIL>`) you replace yourself.
- The AWS region used is **ap-south-1 (Mumbai)**. You can use any region; just change it everywhere.
- ⚠️ means "important: read this or something will break".

### Your values (already filled in throughout this guide)

| Item | Value | Secret? |
|---|---|---|
| Docker Hub user | `srajesh18` | No |
| GitHub user / repo | `Rajesh1828` / `devops-fullstack-app` | No |
| AWS account ID | `332881053981` | No |
| AWS region | `ap-south-1` | No |
| EKS cluster name | `devops-app-eks` | No |
| Docker Hub token, AWS access keys | Keep them in a password manager, in `aws configure` and in GitHub Secrets. **Never** put them in project files or chat | 🔒 Yes |

### What is already done in the project

| Item | Status |
|---|---|
| App, Dockerfiles, Docker Compose, tests | ✅ Done |
| `k8s/base/` + `k8s/overlays/prod/` (Step 2) | ✅ Done (Docker Hub images `docker.io/srajesh18/...`) |
| `eks/cluster.yaml`, `eks/storageclass.yaml` (Step 2) | ✅ Done |
| `.github/workflows/cicd.yml` pipeline: GitHub Actions + Docker Hub (Step 8) | ✅ Done |
| Accounts, cluster, add-ons, GitHub secrets (Steps 1, 3–8) | ⏳ **You do these** |
| RDS (Step 6.1), AWS-native pipeline (Step 9), monitoring (Steps 10/11) | Optional, later |

<div class="pb"></div>

<!--TOC-->

<div class="pb"></div>

# PART 1: PROJECT SETUP

## 1.1 What you are building

A small **Task Board** web app. You can add, complete and delete tasks. The app is simple on purpose: the point is to learn **how to build, ship, run and watch** a real 3-tier application.

```
 Browser
    │
    ▼
 FRONTEND  (React + Vite, served by nginx)            port 8080
    │  /api/*
    ▼
 BACKEND   (Node.js + Express + TypeScript)           port 4000
    │       /health  /ready  /metrics  /api/tasks
    ▼
 DATABASE  (PostgreSQL 17)                            port 5432
```

| Part | Job | Why it's separate |
|---|---|---|
| Frontend | Shows the web page | Static files; very light; scales on its own |
| Backend | Business logic + API | Stateless: any copy can answer any request |
| Database | Stores the data | Stateful: needs a permanent disk and backups |

## 1.2 Folder structure

```
devops-fullstack-app/
├── backend/                     Node.js API
│   ├── src/
│   │   ├── server.ts            starts the app, waits for DB, graceful shutdown
│   │   ├── app.ts               routes: /health /ready /metrics /api/tasks
│   │   ├── config.ts            reads environment variables (PORT, DATABASE_URL)
│   │   ├── db.ts                Postgres connection pool + table creation
│   │   ├── metrics.ts           Prometheus metrics
│   │   └── routes/tasks.ts      create / list / update / delete tasks
│   ├── tests/app.test.ts        unit tests (fake database)
│   └── Dockerfile               2-stage build → small, non-root image
├── frontend/                    React + Vite app
│   ├── src/                     App.tsx, api.ts
│   ├── nginx.conf               serves files + forwards /api to backend
│   └── Dockerfile               build with Node, serve with nginx
├── k8s/
│   ├── base/                    Kubernetes files (used as-is by minikube)
│   └── overlays/prod/           production changes for EKS (ALB, Docker Hub images)
├── eks/                         EKS cluster definition + default StorageClass
├── monitoring/                  Prometheus + Grafana config (local)
├── scripts/smoke-test.sh        end-to-end test of a running app
├── .github/workflows/cicd.yml   CI/CD pipeline (GitHub Actions → Docker Hub → EKS)
├── docs/                        this guide
├── docker-compose.yml           run everything locally
├── docker-compose.monitoring.yml
└── Makefile                     short commands (make up, make test...)
```

### The backend endpoints

| Endpoint | Purpose | Used by |
|---|---|---|
| `GET /health` | "Is the process alive?" | Kubernetes **liveness** probe |
| `GET /ready` | "Can I reach the database?" | Kubernetes **readiness** probe, load balancer |
| `GET /metrics` | Numbers about requests and latency | Prometheus |
| `GET/POST /api/tasks` | List / create tasks | Frontend |
| `PATCH/DELETE /api/tasks/:id` | Update / delete a task | Frontend |

**Key design idea: configuration comes from environment variables.** The backend reads `DATABASE_URL` from the environment. The **same image** runs on your laptop, in Docker, in Kubernetes and against AWS RDS. Only the variable changes. This is called a *12-factor app*.

## 1.3 Install the tools (one time)

| Tool | Why | Install |
|---|---|---|
| Node.js 24 | Run and build the code | `brew install node` |
| Docker Desktop | Build and run containers | docker.com → Download |
| Git | Version control | `brew install git` |
| kubectl | Talk to Kubernetes | Comes with Docker Desktop |
| minikube | Kubernetes on your laptop | `brew install minikube` |

Check:
```bash
node -v && docker -v && git --version && kubectl version --client && minikube version
```

## 1.4 Stage 1: Run locally (developer mode)

Here, the code runs directly on your Mac with hot reload. Only Postgres runs in Docker.

```bash
cd devops-fullstack-app
make install          # npm install in backend and frontend
make dev-db           # start only Postgres in Docker (port 5432)
make dev-backend      # terminal 1 → API on http://localhost:4000
make dev-frontend     # terminal 2 → website on http://localhost:5173
```

**How the frontend reaches the backend here:** `frontend/vite.config.ts` has a proxy. Requests to `/api` are forwarded to `localhost:4000`.

Check that it works:
```bash
curl http://localhost:4000/health       # {"status":"ok",...}
curl http://localhost:4000/ready        # {"status":"ready"}
```

## 1.5 Stage 2: Run everything in Docker (Docker Compose)

```bash
make up               # = docker compose up -d --build --wait
open http://localhost:8080
docker compose ps     # all 3 containers should be "healthy"
make logs             # watch the logs (Ctrl+C to stop)
make down             # stop everything (keeps your data)
make clean            # stop + DELETE the DB data (fresh start)
```

**What happens:**
1. Docker **builds 2 images** from `backend/Dockerfile` and `frontend/Dockerfile`.
2. It **downloads** the official `postgres:17-alpine` image (this one isn't built).
3. It starts `db` first and **waits for its healthcheck** (`pg_isready`), then starts `backend`, then `frontend`.
4. The backend connects to `db:5432`. `db` is the **service name**, and Docker's built-in DNS turns it into an IP address.
5. nginx in the frontend container forwards `/api` to `backend:4000`.

**Why multi-stage Dockerfiles?** Stage 1 has all the build tools (TypeScript, Vite). Stage 2 copies **only the result**. The final image is smaller, faster to download and has less to attack.

**Why `USER node` and `nginx-unprivileged`?** Containers should not run as root. If an attacker breaks in, they get fewer permissions.

## 1.6 Stage 3: Tests

| Test | File | What it checks | Needs Docker? |
|---|---|---|---|
| **Unit test** | `backend/tests/app.test.ts` | The API logic, with a **fake** database | No |
| **Smoke test** | `scripts/smoke-test.sh` | The **whole running app**: frontend → backend → real Postgres | Yes |

```bash
make test             # unit tests + frontend build
make up && make smoke # full app + smoke test
```

The smoke test takes an address, so you can **test any environment** with it, including production on EKS:
```bash
./scripts/smoke-test.sh http://<your-load-balancer-address>
```

## 1.7 Stage 4: Local monitoring

```bash
make monitoring
```
- **Prometheus:** http://localhost:9090. Try the query `rate(http_request_duration_seconds_count[1m])`.
- **Grafana:** http://localhost:3000 (admin / admin). The Prometheus data source is already configured.

Prometheus **pulls** ("scrapes") `/metrics` from the backend every 15 seconds (see `monitoring/prometheus.yml`).

## 1.8 Stage 5: Local Kubernetes (minikube)

```bash
minikube start
minikube addons enable ingress
minikube addons enable metrics-server
make k8s-images        # build the images INSIDE minikube
make k8s-up            # kubectl apply -k k8s/base
kubectl -n devops-app get pods
kubectl -n devops-app port-forward svc/frontend 8080:80     # → http://localhost:8080
```

### What each Kubernetes file does (in `k8s/base/`)

| File | Creates | One-line explanation |
|---|---|---|
| `00-namespace.yaml` | Namespace `devops-app` | A folder that groups the whole app |
| `01-postgres-secret.yaml` | Secret `postgres-secret` | DB user, password and `DATABASE_URL` |
| `02-postgres.yaml` | Service + **StatefulSet** | Database with its **own permanent disk** |
| `03-backend.yaml` | **Deployment** + Service + HPA | 2 backend copies, a fixed name, auto-scaling |
| `04-frontend.yaml` | Deployment + Service | 2 nginx copies, a fixed name |
| `05-ingress.yaml` | Ingress | Front door: `/api` → backend, `/` → frontend |
| `kustomization.yaml` | (list) | One command applies everything |

### How the parts find each other

There are only 2 rules:
1. **A Service finds its pods by label:** Service `selector: app: backend` matches pods with `labels: app: backend`.
2. **Pods call each other by Service name:** the backend calls `postgres:5432`; nginx calls `backend:4000`.

```
Browser → Ingress ─/api→ Service "backend" → backend pods ─"postgres:5432"→ Service "postgres" → postgres-0
                  └─/──→ Service "frontend" → nginx pods ─"backend:4000"→ (same backend Service)
```

The name `postgres-secret` connects 3 files: file 01 **creates** it, file 02 (Postgres) **reads all values** from it to create the user, and file 03 (backend) **reads `DATABASE_URL`** from it to log in. Both sides use the same password.

## 1.9 Put the project on GitHub

Both pipeline options (GitHub Actions and AWS CodePipeline) read your code from GitHub.

```bash
cd devops-fullstack-app
git init
git add .
git commit -m "Initial commit"
# create an EMPTY repo named devops-fullstack-app on github.com, then:
git remote add origin https://github.com/Rajesh1828/devops-fullstack-app.git
git branch -M main
git push -u origin main
```

⚠️ Check that `.env` files were **not** committed: `git ls-files | grep .env` should only show `.env.example` files. The `.gitignore` already excludes them.

<div class="pb"></div>

# PART 2: PRODUCTION ON AWS EKS

## 2.0 The big picture

```
                         ┌─────────────────────── AWS ───────────────────────────┐
 Developer               │                                                       │
   │ git push            │   ┌────────── VPC (private network) ──────────────┐   │
   ▼                     │   │                                               │   │
 GitHub ──► PIPELINE ────┼─► │  EKS cluster                                  │   │
           (test, build, │   │   ├─ frontend pods ┐                          │   │
            push, deploy)│   │   ├─ backend pods  ├◄── ALB (load balancer) ◄─┼───┼── Users
              │          │   │   └─ (postgres pod │         │                │   │
              ▼          │   │       or RDS) ◄────┘         │                │   │
          REGISTRY       │   │                                               │   │
     (ECR or Docker Hub) │   └───────────────────────────────────────────────┘   │
              ▲          │                                                       │
              └── pods pull images                   MONITORING ◄── metrics/logs │
                         │                    (CloudWatch or Prometheus/Grafana) │
                         └───────────────────────────────────────────────────────┘
```

### The order of the work (and why)

| Step | What | Why this order |
|---|---|---|
| 1 | AWS account + tools | Everything needs this |
| 2 | Prepare the project files | Production needs a few extra files |
| 3 | Image registry | The cluster needs images to pull |
| 4 | Create the EKS cluster | The place where the app runs |
| 5 | Cluster add-ons | Disks, load balancer, metrics |
| 6 | Database choice | In-cluster Postgres or RDS |
| 7 | **First deploy by hand** | Prove it works *before* automating. Automating something broken just breaks it faster |
| 8 / 9 | CI/CD pipeline (pick one) | Automate what you did by hand in step 7 |
| 10 / 11 | Monitoring (pick one) | See what happens in production |
| 12 | HTTPS + domain (optional) | Real production access |
| 13 | Day-2 operations | Update, roll back, scale, debug |
| 14 | Production checklist | What real companies add |
| 15 | **Clean up** | Stop paying |

### Which options should you choose?

| If you want to... | Pipeline | Registry | Monitoring |
|---|---|---|---|
| **Learn fastest** (recommended first) | GitHub Actions | Docker Hub | Open source |
| Learn the "all-AWS" way (common in AWS jobs) | CodePipeline + CodeBuild | ECR | CloudWatch |
| The most common real-world combination | GitHub Actions | ECR | Open source (Prometheus/Grafana) |

**Comparing the options:**

| | GitHub Actions | AWS CodePipeline + CodeBuild |
|---|---|---|
| Where the pipeline is defined | `.github/workflows/*.yml` in the repo | `buildspec*.yml` in the repo + a pipeline created in AWS |
| Login to AWS | OIDC role (no stored keys) | Runs inside AWS: IAM service role |
| Setup effort | Low | Medium (more console steps) |
| Cost | Free minutes for public repos | Pay per build minute (small) |

| | Amazon ECR | Docker Hub |
|---|---|---|
| Pull from EKS | Automatic (node IAM role) | Public repo: automatic. Private: needs an imagePullSecret |
| Creates repos automatically | No, create them first | Yes |
| Security scan | Built in (scan on push) | Paid plans / use Trivy |
| Best for | AWS production | Learning, open source |

| | CloudWatch (AWS native) | Prometheus + Grafana + Loki (open source) |
|---|---|---|
| Install | 1 EKS add-on | 3 Helm charts |
| Runs | Managed by AWS | Inside your cluster (you maintain it) |
| App metrics (`/metrics`) | Needs extra setup | Built in |
| Cost | Pay per GB of logs and metrics | Only the cluster resources |
| Skill value | AWS jobs | Any cloud, very popular |

<div class="pb"></div>

## Step 1: AWS account and tools

### 1.1 Secure the AWS account (do this first!)

1. **Turn on MFA for the root user:** Console → your name (top right) → Security credentials → Assign MFA.
2. **Don't use root for daily work.** Create an admin user: IAM → Users → Create user `admin` → attach `AdministratorAccess` → create an **access key** for the CLI.
3. **Create a budget alarm** so you get an email before costs grow:

```bash
aws budgets create-budget --account-id 332881053981 \
  --budget '{"BudgetName":"monthly-20","BudgetLimit":{"Amount":"20","Unit":"USD"},"TimeUnit":"MONTHLY","BudgetType":"COST"}' \
  --notifications-with-subscribers '[{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":80},"Subscribers":[{"SubscriptionType":"EMAIL","Address":"<YOUR_EMAIL>"}]}]'
```
(Or in the Console: Billing → Budgets → Create budget.)

### 1.2 Install the CLI tools

```bash
brew install awscli eksctl helm
```

| Tool | Why |
|---|---|
| `aws` | Control any AWS service from the terminal |
| `eksctl` | Creates and deletes EKS clusters with one command (it uses CloudFormation behind the scenes) |
| `helm` | A "package manager" for Kubernetes. It installs ready-made apps (load balancer controller, Prometheus...) |
| `kubectl` | Talk to the cluster (you already have it) |

### 1.3 Log in and set variables

```bash
aws configure
#   AWS Access Key ID:     <from the admin user>
#   AWS Secret Access Key: <...>
#   Default region name:   ap-south-1
#   Default output format: json

aws sts get-caller-identity        # shows your account number = login works
```

**Set these variables in every new terminal.** Many commands below use them:
```bash
export AWS_REGION=ap-south-1
export CLUSTER=devops-app-eks
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
echo $ACCOUNT_ID
```

<div class="pb"></div>

## Step 2: Prepare the project for production

Your project works locally. Production needs a **few extra files**.

✅ **All of Step 2 is already done in this project.** Read it to understand what each file does and why. You don't need to create anything.

### 2.1 Reorganize `k8s/` into `base` + `overlays`

**Why:** local (minikube) and production (EKS) need slightly different settings: a different image address, an AWS load balancer instead of nginx, maybe RDS instead of in-cluster Postgres. **Kustomize overlays** let you keep **one copy** of the main files (the *base*) and write **only the differences** for each environment (the *overlays*).

⚠️ Kustomize doesn't allow an overlay *inside* the folder it builds on (it reports a "cycle detected" error). That's why the base files move into their own folder.

This was done by moving the 7 files from `k8s/` into `k8s/base/` (their content didn't change). Two lines in the `Makefile` were updated so local Kubernetes still works:
```makefile
k8s-up:          ## Deploy to current kube context
	kubectl apply -k k8s/base
	kubectl -n devops-app rollout status deploy/backend --timeout=180s

k8s-down:        ## Remove from cluster
	kubectl delete -k k8s/base
```

The new structure:
```
k8s/
├── base/                         ← the files you already have (unchanged)
│   ├── 00-namespace.yaml ... 05-ingress.yaml
│   └── kustomization.yaml
└── overlays/
    ├── prod/                     ← EKS with in-cluster Postgres
    └── prod-rds/                 ← EKS with AWS RDS (Step 6, optional)
```

### 2.2 The production overlay (`k8s/overlays/prod/`)

**File: `k8s/overlays/prod/kustomization.yaml`**
```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../../base                     # start from the base files
patches:
  - path: ingress-alb.yaml         # use the AWS load balancer
  - path: service-healthchecks.yaml
  - path: service-monitoring.yaml  # labels/port names for Prometheus
images:                            # the pipeline changes newTag on every deploy
  - name: devops-backend
    newName: docker.io/srajesh18/devops-backend
    newTag: v1
  - name: devops-frontend
    newName: docker.io/srajesh18/devops-frontend
    newTag: v1
```

To switch to **ECR** later, change both `newName` lines to `332881053981.dkr.ecr.ap-south-1.amazonaws.com/devops-backend` (and `.../devops-frontend`).

**File: `k8s/overlays/prod/ingress-alb.yaml`** (replaces the nginx Ingress with an AWS Application Load Balancer)
```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: devops-app
  namespace: devops-app
  annotations:
    alb.ingress.kubernetes.io/scheme: internet-facing   # public, reachable from the internet
    alb.ingress.kubernetes.io/target-type: ip           # send traffic straight to pod IPs
spec:
  ingressClassName: alb             # handled by the AWS Load Balancer Controller (Step 5)
  rules:
    - http:                         # no "host:" = answer on the ALB's own address
        paths:
          - path: /api
            pathType: Prefix
            backend:
              service: { name: backend, port: { number: 4000 } }
          - path: /
            pathType: Prefix
            backend:
              service: { name: frontend, port: { number: 80 } }
```

**File: `k8s/overlays/prod/service-healthchecks.yaml`**
```yaml
apiVersion: v1
kind: Service
metadata:
  name: backend
  namespace: devops-app
  annotations:
    alb.ingress.kubernetes.io/healthcheck-path: /health
---
apiVersion: v1
kind: Service
metadata:
  name: frontend
  namespace: devops-app
  annotations:
    alb.ingress.kubernetes.io/healthcheck-path: /healthz
```
⚠️ **Why this matters:** by default, the ALB checks each pod at path `/`. The backend returns **404** for `/`, so the ALB would mark every backend pod **unhealthy** and every `/api` request would fail with **503**. These annotations tell the ALB which path to check.

**File: `k8s/overlays/prod/service-monitoring.yaml`**
```yaml
apiVersion: v1
kind: Service
metadata:
  name: backend
  namespace: devops-app
  labels:
    app: backend          # Prometheus finds the Service by this label
spec:
  ports:
    - port: 4000
      name: http          # Prometheus refers to the port by this name
```
This is only needed for open-source monitoring (Step 11), but it's harmless to always include.

**Check the result** (it prints the final YAML without changing anything):
```bash
kubectl kustomize k8s/overlays/prod | grep -E "image:|ingressClassName|healthcheck"
```

### 2.3 The EKS cluster definition

**File: `eks/cluster.yaml`** (new folder `eks/`)
```yaml
apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig
metadata:
  name: devops-app-eks
  region: ap-south-1

accessConfig:
  authenticationMode: API_AND_CONFIG_MAP   # lets us give pipelines access with "access entries"

iam:
  withOIDC: true          # lets pods get AWS permissions safely (IRSA), with no stored keys

managedNodeGroups:
  - name: default
    instanceType: t3.medium   # 2 vCPU, 4 GB RAM, x86 (amd64)
    minSize: 1
    maxSize: 3
    desiredCapacity: 2
    privateNetworking: true   # nodes in private subnets, not reachable from the internet
    volumeSize: 20

addons:
  - name: aws-ebs-csi-driver  # lets Kubernetes create AWS EBS disks (needed by Postgres)
    wellKnownPolicies:
      ebsCSIController: true
```

**File: `eks/storageclass.yaml`**
```yaml
apiVersion: storage.k8s.io/v1
kind: StorageClass
metadata:
  name: gp3
  annotations:
    storageclass.kubernetes.io/is-default-class: "true"
provisioner: ebs.csi.aws.com
volumeBindingMode: WaitForFirstConsumer   # create the disk in the same zone as the pod
allowVolumeExpansion: true
parameters:
  type: gp3
```

### 2.4 Summary: production files

| File | Purpose | Status |
|---|---|---|
| `k8s/base/*` | Your existing K8s files, moved | ✅ In the project |
| `k8s/overlays/prod/*` (4 files) | EKS differences | ✅ In the project |
| `eks/cluster.yaml` | Cluster definition | ✅ In the project |
| `eks/storageclass.yaml` | Default disk type | ✅ In the project |
| `.github/workflows/cicd.yml` | Pipeline, Option A (Step 8) | ✅ In the project (Docker Hub version) |
| `buildspec-build.yml`, `buildspec-deploy.yml` | Pipeline, Option B (Step 9) | Add only if you choose Option B |
| `k8s/overlays/prod-rds/*` | Use RDS (Step 6.1) | Add only if you choose RDS |
| `monitoring/k8s/*` | ServiceMonitor, alert rules (Step 11) | Add only for open-source monitoring |

<div class="pb"></div>

## Step 3: Image registry

⚠️ **Mac with an Apple chip (M1/M2/M3/M4):** your Mac builds **ARM** images by default, but EKS `t3.medium` nodes are **x86 (amd64)**. Always build with `--platform linux/amd64` on your Mac. Otherwise pods crash with `exec format error`. Pipelines run on amd64 machines, so they don't need this.

### Option A: Amazon ECR

**Create the repositories** (ECR does not create them on push):
```bash
for repo in devops-backend devops-frontend; do
  aws ecr create-repository --repository-name $repo \
    --image-scanning-configuration scanOnPush=true \
    --image-tag-mutability IMMUTABLE
done
```
- `scanOnPush=true`: AWS scans every image for known vulnerabilities (free basic scan).
- `IMMUTABLE`: a tag like `a1b2c3d` can never be overwritten, so you always know exactly what's running.

**Delete old images automatically** (a lifecycle policy, to save storage costs):
```bash
for repo in devops-backend devops-frontend; do
  aws ecr put-lifecycle-policy --repository-name $repo --lifecycle-policy-text \
   '{"rules":[{"rulePriority":1,"description":"keep last 20","selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":20},"action":{"type":"expire"}}]}'
done
```

**First push by hand:**
```bash
export REGISTRY=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com
aws ecr get-login-password | docker login --username AWS --password-stdin $REGISTRY

docker build --platform linux/amd64 -t $REGISTRY/devops-backend:v1  ./backend
docker build --platform linux/amd64 -t $REGISTRY/devops-frontend:v1 ./frontend
docker push $REGISTRY/devops-backend:v1
docker push $REGISTRY/devops-frontend:v1

aws ecr describe-image-scan-findings --repository-name devops-backend --image-id imageTag=v1 \
  --query 'imageScanFindings.findingSeverityCounts'
```

**How EKS pulls from ECR:** the worker nodes' IAM role (created by eksctl) already has the `AmazonEC2ContainerRegistryReadOnly` policy. **No passwords are needed.**

### Option B: Docker Hub

1. Create an account at hub.docker.com.
2. Account Settings → **Personal access tokens** → Generate (Read & Write). **Use the token, not your password.**
3. Push by hand:

```bash
export REGISTRY=docker.io/srajesh18
docker login -u srajesh18          # paste the token as the password

docker build --platform linux/amd64 -t $REGISTRY/devops-backend:v1  ./backend
docker build --platform linux/amd64 -t $REGISTRY/devops-frontend:v1 ./frontend
docker push $REGISTRY/devops-backend:v1
docker push $REGISTRY/devops-frontend:v1
```

4. On hub.docker.com, make sure both repositories are **Public**. Then EKS can pull them with no login.

**If you want private Docker Hub repos,** Kubernetes needs a login (an *imagePullSecret*):
```bash
kubectl create namespace devops-app
kubectl -n devops-app create secret docker-registry dockerhub-creds \
  --docker-server=https://index.docker.io/v1/ \
  --docker-username=srajesh18 --docker-password=<TOKEN>
# make every pod in the namespace use it:
kubectl -n devops-app patch serviceaccount default \
  -p '{"imagePullSecrets":[{"name":"dockerhub-creds"}]}'
```

⚠️ **Docker Hub pull limits:** anonymous pulls are rate-limited. Pipelines on shared machines (CodeBuild, GitHub runners) can hit the limit when downloading `node:24-alpine` or `postgres`. **Log in to Docker Hub in the pipeline even when you push to ECR**, or change `FROM node:24-alpine` to the AWS mirror `FROM public.ecr.aws/docker/library/node:24-alpine`.

### Use the right images in the overlay

`k8s/overlays/prod/kustomization.yaml` already points to `docker.io/srajesh18/devops-backend` and `devops-frontend` with `newTag: v1`. It only needs changing if you switch to ECR.

<div class="pb"></div>

## Step 4: Create the EKS cluster

```bash
eksctl create cluster -f eks/cluster.yaml      # takes 15–20 minutes
```

**What eksctl creates for you:**

| Resource | Purpose |
|---|---|
| VPC with public + private subnets in 2–3 zones | The private network |
| NAT gateway | Lets private nodes reach the internet (to pull images) |
| EKS control plane | The Kubernetes "brain", managed by AWS |
| Managed node group: 2× t3.medium | The servers where pods run |
| OIDC provider | Lets pods use IAM roles (IRSA) |
| EBS CSI driver add-on | Creates disks for Postgres |
| Subnet tags (`kubernetes.io/role/elb`) | Tells the load balancer controller where to put the ALB |
| `~/.kube/config` entry | So `kubectl` talks to the new cluster |

**Check:**
```bash
kubectl get nodes                       # 2 nodes, STATUS Ready
kubectl config current-context          # should mention devops-app-eks
kubectl get pods -n kube-system         # system pods Running
```

⚠️ **Several clusters:** kubectl talks to **one cluster at a time** (the "context"). Switch between minikube and EKS with:
```bash
kubectl config get-contexts
kubectl config use-context <name>
```

<div class="pb"></div>

## Step 5: Cluster add-ons

### 5.1 Default StorageClass (disks)

```bash
kubectl get storageclass
```
If **no** line says `(default)`, apply the gp3 class:
```bash
kubectl apply -f eks/storageclass.yaml
```
**Why:** the Postgres StatefulSet asks for a 1 GiB disk but doesn't name a disk type. With no default StorageClass, the request is never fulfilled and `postgres-0` stays **Pending** forever.

### 5.2 metrics-server (for the HPA autoscaler and `kubectl top`)

```bash
kubectl apply -f https://github.com/kubernetes-sigs/metrics-server/releases/latest/download/components.yaml
kubectl top nodes          # works after ~1 minute
```

### 5.3 AWS Load Balancer Controller (for the ALB Ingress)

**Why:** an Ingress object does nothing by itself. A *controller* must read it and create a real load balancer. The AWS Load Balancer Controller reads `ingressClassName: alb` and creates an **Application Load Balancer** in AWS.

**1. Create the IAM policy** the controller needs (to create ALBs, target groups, security groups):
```bash
curl -o alb-iam-policy.json https://raw.githubusercontent.com/kubernetes-sigs/aws-load-balancer-controller/main/docs/install/iam_policy.json
aws iam create-policy --policy-name AWSLoadBalancerControllerIAMPolicy \
  --policy-document file://alb-iam-policy.json
```

**2. Create a Kubernetes service account linked to an IAM role** (this is IRSA: the pod gets AWS permissions with no stored keys):
```bash
eksctl create iamserviceaccount \
  --cluster $CLUSTER --namespace kube-system \
  --name aws-load-balancer-controller \
  --attach-policy-arn arn:aws:iam::$ACCOUNT_ID:policy/AWSLoadBalancerControllerIAMPolicy \
  --override-existing-serviceaccounts --approve
```

**3. Install the controller with Helm:**
```bash
export VPC_ID=$(aws eks describe-cluster --name $CLUSTER --query cluster.resourcesVpcConfig.vpcId --output text)
helm repo add eks https://aws.github.io/eks-charts && helm repo update
helm install aws-load-balancer-controller eks/aws-load-balancer-controller -n kube-system \
  --set clusterName=$CLUSTER \
  --set serviceAccount.create=false \
  --set serviceAccount.name=aws-load-balancer-controller \
  --set region=$AWS_REGION --set vpcId=$VPC_ID

kubectl -n kube-system get deploy aws-load-balancer-controller     # READY 2/2
```

<div class="pb"></div>

## Step 6: Database: in-cluster Postgres or AWS RDS

| | In-cluster Postgres (StatefulSet) | AWS RDS |
|---|---|---|
| Already in the project | ✅ Yes (`02-postgres.yaml`) | Needs extra setup |
| Backups | You do them | Automatic, daily |
| High availability | 1 pod in 1 zone | Multi-AZ option |
| Upgrades / patching | You | AWS |
| Cost | Only the disk | ~$15–20/month (db.t4g.micro) |
| Use | **Learning** | **Real production** |

**For your first deployment, use in-cluster Postgres** (overlay `prod`). It needs nothing extra. Do the RDS part later, after everything else works.

### 6.1 (Optional) Production database with RDS + Secrets Manager

**Idea:**
- RDS runs Postgres. Its password is created and stored by AWS in **Secrets Manager**, so no human ever sees it.
- The open-source **External Secrets Operator (ESO)** copies it into a Kubernetes Secret called `postgres-secret`.
- The backend reads `DATABASE_URL` exactly as before. **No TypeScript code changes.**

**1. Network: put RDS in the cluster's private subnets and allow only the cluster to connect**
```bash
export VPC_ID=$(aws eks describe-cluster --name $CLUSTER --query cluster.resourcesVpcConfig.vpcId --output text)
export CLUSTER_SG=$(aws eks describe-cluster --name $CLUSTER --query cluster.resourcesVpcConfig.clusterSecurityGroupId --output text)
export PRIVATE_SUBNETS=$(aws ec2 describe-subnets \
  --filters Name=vpc-id,Values=$VPC_ID Name=tag:kubernetes.io/role/internal-elb,Values=1 \
  --query 'Subnets[].SubnetId' --output text)

aws rds create-db-subnet-group --db-subnet-group-name devops-app-db \
  --db-subnet-group-description "devops app" --subnet-ids $PRIVATE_SUBNETS

export DB_SG=$(aws ec2 create-security-group --group-name devops-app-db \
  --description "Postgres from EKS" --vpc-id $VPC_ID --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id $DB_SG \
  --protocol tcp --port 5432 --source-group $CLUSTER_SG
```
**Why:** RDS isn't reachable from the internet. Only things using the **cluster security group** (the EKS nodes and pods) can connect on port 5432.

**2. Create the database** (takes about 10 minutes):
```bash
aws rds create-db-instance --db-instance-identifier devops-app-db \
  --engine postgres --engine-version 17 --db-instance-class db.t4g.micro \
  --allocated-storage 20 --storage-type gp3 \
  --db-name appdb --master-username app \
  --manage-master-user-password \
  --db-subnet-group-name devops-app-db --vpc-security-group-ids $DB_SG \
  --no-publicly-accessible --backup-retention-period 7

aws rds wait db-instance-available --db-instance-identifier devops-app-db
export RDS_HOST=$(aws rds describe-db-instances --db-instance-identifier devops-app-db --query 'DBInstances[0].Endpoint.Address' --output text)
export RDS_SECRET_ARN=$(aws rds describe-db-instances --db-instance-identifier devops-app-db --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text)
echo $RDS_HOST $RDS_SECRET_ARN
```
`--manage-master-user-password` makes AWS generate the password and store it in Secrets Manager. It can also rotate it.

**3. Code change for SSL: `backend/Dockerfile`** (runtime stage, before `USER node`)
```dockerfile
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /certs/rds-ca.pem
```
**Why:** RDS (Postgres 15+) requires encrypted connections. The `pg` driver verifies the server certificate, and Node.js doesn't trust Amazon's RDS certificate authority by default. This puts Amazon's certificate into the image. Rebuild and push the backend image after this change.

**4. Install External Secrets Operator:**
```bash
helm repo add external-secrets https://charts.external-secrets.io && helm repo update
helm install external-secrets external-secrets/external-secrets \
  -n external-secrets --create-namespace
```

**5. Give ESO permission to read only that secret** (IRSA again):
```bash
cat > eso-policy.json <<EOF
{ "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow",
    "Action": ["secretsmanager:GetSecretValue","secretsmanager:DescribeSecret"],
    "Resource": "$RDS_SECRET_ARN" }] }
EOF
aws iam create-policy --policy-name devops-app-read-db-secret --policy-document file://eso-policy.json

kubectl create namespace devops-app
eksctl create iamserviceaccount --cluster $CLUSTER --namespace devops-app \
  --name external-secrets-sa \
  --attach-policy-arn arn:aws:iam::$ACCOUNT_ID:policy/devops-app-read-db-secret --approve
```

**6. The `prod-rds` overlay.** Copy the prod overlay: `cp -r k8s/overlays/prod k8s/overlays/prod-rds`, then add these files.

**File: `k8s/overlays/prod-rds/delete-postgres.yaml`** (removes the in-cluster DB and the plain-text secret)
```yaml
$patch: delete
apiVersion: apps/v1
kind: StatefulSet
metadata: { name: postgres, namespace: devops-app }
---
$patch: delete
apiVersion: v1
kind: Service
metadata: { name: postgres, namespace: devops-app }
---
$patch: delete
apiVersion: v1
kind: Secret
metadata: { name: postgres-secret, namespace: devops-app }
```

**File: `k8s/overlays/prod-rds/external-secret.yaml`**
```yaml
apiVersion: external-secrets.io/v1
kind: SecretStore
metadata:
  name: aws-secrets
  namespace: devops-app
spec:
  provider:
    aws:
      service: SecretsManager
      region: ap-south-1
      auth:
        jwt:
          serviceAccountRef:
            name: external-secrets-sa
---
apiVersion: external-secrets.io/v1
kind: ExternalSecret
metadata:
  name: postgres-secret
  namespace: devops-app
spec:
  refreshInterval: 1h               # picks up a rotated password automatically
  secretStoreRef:
    name: aws-secrets
    kind: SecretStore
  target:
    name: postgres-secret           # the SAME name the backend already reads
    template:
      data:
        DATABASE_URL: "postgres://{{ .username }}:{{ .password | urlquery }}@<RDS_HOST>:5432/appdb?sslmode=verify-full&sslrootcert=/certs/rds-ca.pem"
  dataFrom:
    - extract:
        key: <RDS_SECRET_ARN>
```
(If your ESO version is older than 0.17, use `apiVersion: external-secrets.io/v1beta1`.)

**File: `k8s/overlays/prod-rds/kustomization.yaml`** (adds 2 lines to the prod version)
```yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - ../../base
  - external-secret.yaml            # NEW
patches:
  - path: ingress-alb.yaml
  - path: service-healthchecks.yaml
  - path: service-monitoring.yaml
  - path: delete-postgres.yaml      # NEW
images:
  - name: devops-backend
    newName: docker.io/srajesh18/devops-backend
    newTag: v2                      # the image WITH the RDS certificate
  - name: devops-frontend
    newName: docker.io/srajesh18/devops-frontend
    newTag: v1
```

When using RDS, deploy `k8s/overlays/prod-rds` instead of `k8s/overlays/prod` (in Step 7 and in the pipelines).

<div class="pb"></div>

## Step 7: First deployment by hand

**Why by hand first:** if something is wrong (an image name, a disk, a load balancer), you can see it and fix it immediately. A pipeline only automates the same commands.

```bash
kubectl apply -k k8s/overlays/prod
kubectl -n devops-app get pods -w            # wait for all Running (Ctrl+C)
kubectl -n devops-app rollout status deploy/backend
kubectl -n devops-app get pvc                # data-postgres-0 should be Bound
```

**Get the public address of the ALB** (the first time takes 2–4 minutes):
```bash
kubectl -n devops-app get ingress devops-app
export APP_URL=http://$(kubectl -n devops-app get ingress devops-app -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')
echo $APP_URL
```

**Test it:**
```bash
curl $APP_URL/api/tasks
./scripts/smoke-test.sh $APP_URL
open $APP_URL
```

🎉 **Your app is now running on AWS EKS.**

### What happened, step by step

1. `kubectl apply -k` → Kustomize merged **base + overlay** and replaced the image names.
2. Kubernetes created the pods. The nodes **pulled the images** from ECR or Docker Hub.
3. The StatefulSet asked for a disk → the **EBS CSI driver** created an AWS EBS volume.
4. The Ingress with `ingressClassName: alb` → the **AWS Load Balancer Controller** created an ALB, with target groups pointing to the pod IPs.
5. The ALB checks `/health` and `/healthz` → healthy → it starts sending traffic.

<div class="pb"></div>

## Step 8: CI/CD Option A: GitHub Actions

### 8.1 The pipeline flow

```
git push to main
   │
   ├─ test         backend typecheck + unit tests, frontend build
   ├─ integration  docker compose up + smoke test
   ├─ build-push   build 2 images, tag = git commit SHA, push to registry, scan
   └─ deploy       (waits for approval) → kubectl apply → rollout → smoke test on ALB
```
Pull requests run only **test** and **integration**. Nothing is pushed or deployed from a pull request.

### 8.2 Let GitHub log in to AWS without stored keys (OIDC)

**Why OIDC:** instead of saving an AWS access key in GitHub (a long-lived password that can leak), GitHub proves "I am a workflow from repo X" and gets **temporary credentials** for 1 hour.

**1. Trust GitHub as an identity provider** (once per AWS account):
```bash
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com \
  --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1
```

**2. Create a role that only YOUR repo can use:**
```bash
cat > gha-trust.json <<EOF
{ "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Federated": "arn:aws:iam::$ACCOUNT_ID:oidc-provider/token.actions.githubusercontent.com" },
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
      "StringLike":   { "token.actions.githubusercontent.com:sub": "repo:Rajesh1828/devops-fullstack-app:*" }
    } }] }
EOF
aws iam create-role --role-name github-actions-deploy --assume-role-policy-document file://gha-trust.json

# allow: push to ECR (skip this one if you use Docker Hub)
aws iam attach-role-policy --role-name github-actions-deploy \
  --policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryPowerUser
# allow: find the cluster (needed by "aws eks update-kubeconfig")
aws iam put-role-policy --role-name github-actions-deploy --policy-name eks-describe \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"eks:DescribeCluster","Resource":"*"}]}'
```

**3. Let that role use kubectl on the cluster** (an EKS *access entry*):
```bash
aws eks create-access-entry --cluster-name $CLUSTER \
  --principal-arn arn:aws:iam::$ACCOUNT_ID:role/github-actions-deploy
aws eks associate-access-policy --cluster-name $CLUSTER \
  --principal-arn arn:aws:iam::$ACCOUNT_ID:role/github-actions-deploy \
  --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy \
  --access-scope type=cluster
```
**Why 2 permission systems?** IAM decides "can you talk to AWS / EKS?". The **access entry** decides "what can you do **inside** Kubernetes?". You need both. Cluster admin is used here because the base creates a Namespace (a cluster-wide object). In a real company, you'd limit it further.

### 8.3 GitHub settings

Repo → **Settings → Secrets and variables → Actions**:

| Name | Type | Value | Needed for |
|---|---|---|---|
| `AWS_ROLE_ARN` | Secret | `arn:aws:iam::332881053981:role/github-actions-deploy` | Always (deploy) |
| `DOCKERHUB_USERNAME` | Secret | `srajesh18` | Always (this project uses Docker Hub) |
| `DOCKERHUB_TOKEN` | Secret | Docker Hub access token | Always (this project uses Docker Hub) |

Repo → **Settings → Environments → New environment** `production` → enable **Required reviewers** → add yourself.
**Why:** the `deploy` job waits until you click **Approve** in GitHub. This gives you a manual gate before production.

### 8.4 The workflow file

✅ **Already in the project:** `.github/workflows/cicd.yml` (Docker Hub version). The ECR changes are in 8.5.

```yaml
name: CI/CD

on:
  push:
    branches: [main]
  pull_request:

env:
  AWS_REGION: ap-south-1
  CLUSTER_NAME: devops-app-eks
  REGISTRY: docker.io/srajesh18
  OVERLAY: k8s/overlays/prod

permissions:
  contents: read
  id-token: write          # required for AWS OIDC login (deploy job)

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 24 }
      - name: Backend - typecheck, test, build
        working-directory: backend
        run: npm ci && npm run typecheck && npm test && npm run build
      - name: Frontend - build
        working-directory: frontend
        run: npm ci && npm run build

  integration:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: docker compose up -d --build --wait
      - run: ./scripts/smoke-test.sh http://localhost:8080
      - if: always()
        run: docker compose logs && docker compose down -v

  build-push:
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    needs: integration
    runs-on: ubuntu-latest
    strategy:
      matrix:
        service: [backend, frontend]
    steps:
      - uses: actions/checkout@v4
      - uses: docker/login-action@v3
        with:
          username: ${{ secrets.DOCKERHUB_USERNAME }}
          password: ${{ secrets.DOCKERHUB_TOKEN }}
      - uses: docker/setup-buildx-action@v3
      - uses: docker/build-push-action@v6
        with:
          context: ./${{ matrix.service }}
          push: true
          tags: ${{ env.REGISTRY }}/devops-${{ matrix.service }}:${{ github.sha }}
          cache-from: type=gha,scope=${{ matrix.service }}
          cache-to: type=gha,mode=max,scope=${{ matrix.service }}
      - name: Security scan (fail on CRITICAL with a fix available)
        uses: aquasecurity/trivy-action@master
        with:
          image-ref: ${{ env.REGISTRY }}/devops-${{ matrix.service }}:${{ github.sha }}
          severity: CRITICAL
          ignore-unfixed: true
          exit-code: "1"

  deploy:
    needs: build-push
    runs-on: ubuntu-latest
    environment: production          # waits for manual approval
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_ROLE_ARN }}
          aws-region: ${{ env.AWS_REGION }}
      - run: aws eks update-kubeconfig --name $CLUSTER_NAME --region $AWS_REGION
      - name: Install kustomize
        run: |
          curl -s "https://raw.githubusercontent.com/kubernetes-sigs/kustomize/master/hack/install_kustomize.sh" | bash
          sudo mv kustomize /usr/local/bin/
      - name: Use the images just built
        working-directory: ${{ env.OVERLAY }}
        run: |
          kustomize edit set image devops-backend=$REGISTRY/devops-backend:${{ github.sha }}
          kustomize edit set image devops-frontend=$REGISTRY/devops-frontend:${{ github.sha }}
      - run: kubectl apply -k $OVERLAY
      - run: kubectl -n devops-app rollout status deploy/backend  --timeout=300s
      - run: kubectl -n devops-app rollout status deploy/frontend --timeout=300s
      - name: Smoke test production
        run: |
          HOST=$(kubectl -n devops-app get ingress devops-app -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')
          for i in $(seq 1 30); do curl -fs "http://$HOST/" >/dev/null && break; sleep 10; done
          ./scripts/smoke-test.sh "http://$HOST"
```

**Line by line, the important parts:**

| Part | Why |
|---|---|
| `id-token: write` | Lets the workflow ask GitHub for an OIDC token to log in to AWS |
| `docker/login-action` | Logs in to Docker Hub with the token from GitHub Secrets |
| Tag = `github.sha` | Every image is tied to an **exact commit**. Rollback = deploy an older SHA |
| `cache-from/to: type=gha` | Reuses Docker layers between runs, so builds are faster |
| Trivy `exit-code: "1"` | **Blocks** images with critical vulnerabilities that have a fix available |
| `environment: production` | Manual approval before deploy |
| `kustomize edit set image` | Writes the new tag into the overlay **only on the build machine** (not committed) |
| `rollout status` | Waits until the new pods are **ready**. If they don't become ready, the job **fails** |
| Smoke test on the ALB | Proves the real production URL works after the deploy |

### 8.5 ECR instead of Docker Hub: the changes (optional)

1. Create the ECR repositories (Step 3, Option A).
2. `env:` → `REGISTRY: 332881053981.dkr.ecr.ap-south-1.amazonaws.com`
3. In `build-push`, **replace** the `docker/login-action` step with these 2 steps:
```yaml
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_ROLE_ARN }}
          aws-region: ${{ env.AWS_REGION }}
      - uses: aws-actions/amazon-ecr-login@v2
```
4. Give the IAM role push permission:
```bash
aws iam attach-role-policy --role-name github-actions-deploy \
  --policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryPowerUser
```
5. Change both `newName` lines in `k8s/overlays/prod/kustomization.yaml` to the ECR address.

### 8.6 Run it

```bash
git add . && git commit -m "Add CI/CD pipeline" && git push
```
GitHub → **Actions** tab → watch the jobs → click **Review deployments → Approve** when `deploy` waits.

<div class="pb"></div>

## Step 9: CI/CD Option B: AWS native (CodePipeline + CodeBuild)

### 9.1 How the AWS services fit together

```
GitHub ──(CodeConnections)──► CodePipeline
                                 │
                                 ├─ Stage 1  Source        get the code from GitHub
                                 ├─ Stage 2  Build         CodeBuild "devops-build":  tests → docker build → push → scan
                                 ├─ Stage 3  Approval      manual approve (optional email)
                                 └─ Stage 4  Deploy        CodeBuild "devops-deploy": kubectl apply → rollout → smoke test
```

| Service | Role |
|---|---|
| **CodeConnections** (formerly CodeStar Connections) | Secure link between AWS and your GitHub account |
| **CodePipeline** | The conductor: runs the stages in order, on every push |
| **CodeBuild** | Runs commands in a temporary container (like a GitHub Actions job). Steps are in `buildspec.yml` |

⚠️ **Two facts that confuse many people:**
1. **CodeCommit** (AWS's own Git hosting) is **closed to new customers** since July 2024. Use GitHub as the source.
2. **CodeDeploy does not deploy to EKS.** It supports EC2, ECS and Lambda only. For EKS, the deploy stage is a **CodeBuild project that runs kubectl**, as in this guide. Newer CodePipeline versions also have a built-in "Amazon EKS" deploy action, but CodeBuild shows every command clearly, so it's better for learning.

### 9.2 Add the buildspec files to the repo

**File: `buildspec-build.yml`** (repo root)
```yaml
version: 0.2

env:
  shell: bash
  # Docker Hub login (avoids pull limits; required if you push to Docker Hub).
  # Format: <secret-name>:<json-key>
  secrets-manager:
    DOCKERHUB_USERNAME: dockerhub:username
    DOCKERHUB_TOKEN: dockerhub:token

phases:
  install:
    runtime-versions:
      nodejs: 22
  pre_build:
    commands:
      - ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
      - REGISTRY=$ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com
      - TAG=${CODEBUILD_RESOLVED_SOURCE_VERSION:0:7}
      - echo "Building tag $TAG"
      - echo "$DOCKERHUB_TOKEN" | docker login -u "$DOCKERHUB_USERNAME" --password-stdin
      - aws ecr get-login-password | docker login --username AWS --password-stdin $REGISTRY
  build:
    commands:
      - (cd backend  && npm ci && npm run typecheck && npm test)
      - (cd frontend && npm ci && npm run build)
      - docker build -t $REGISTRY/devops-backend:$TAG  ./backend
      - docker build -t $REGISTRY/devops-frontend:$TAG ./frontend
      - docker push $REGISTRY/devops-backend:$TAG
      - docker push $REGISTRY/devops-frontend:$TAG
  post_build:
    commands:
      - echo "Pushed $REGISTRY/devops-backend:$TAG and devops-frontend:$TAG"
```

**File: `buildspec-deploy.yml`** (repo root)
```yaml
version: 0.2

env:
  shell: bash
  variables:
    CLUSTER_NAME: devops-app-eks
    OVERLAY: k8s/overlays/prod
    KUBECTL_VERSION: v1.33.0      # match your cluster: aws eks describe-cluster --name devops-app-eks --query cluster.version

phases:
  install:
    commands:
      - curl -sLO "https://dl.k8s.io/release/$KUBECTL_VERSION/bin/linux/amd64/kubectl"
      - chmod +x kubectl && mv kubectl /usr/local/bin/
      - curl -s "https://raw.githubusercontent.com/kubernetes-sigs/kustomize/master/hack/install_kustomize.sh" | bash
      - mv kustomize /usr/local/bin/
  pre_build:
    commands:
      - ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
      - REGISTRY=$ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com
      - TAG=${CODEBUILD_RESOLVED_SOURCE_VERSION:0:7}
      - aws eks update-kubeconfig --name $CLUSTER_NAME
  build:
    commands:
      - cd $OVERLAY
      - kustomize edit set image devops-backend=$REGISTRY/devops-backend:$TAG
      - kustomize edit set image devops-frontend=$REGISTRY/devops-frontend:$TAG
      - cd $CODEBUILD_SRC_DIR
      - kubectl apply -k $OVERLAY
      - kubectl -n devops-app rollout status deploy/backend  --timeout=300s
      - kubectl -n devops-app rollout status deploy/frontend --timeout=300s
      - HOST=$(kubectl -n devops-app get ingress devops-app -o jsonpath='{.status.loadBalancer.ingress[0].hostname}')
      - for i in $(seq 1 30); do curl -fs "http://$HOST/" >/dev/null && break; sleep 10; done
      - ./scripts/smoke-test.sh "http://$HOST"
```

| Part | Why |
|---|---|
| `env.shell: bash` | Allows `${VAR:0:7}` (the first 7 characters of the commit ID) |
| `CODEBUILD_RESOLVED_SOURCE_VERSION` | The commit ID. Both stages get the **same** one, so the deploy uses exactly the image that was built |
| Push inside `build`, not `post_build` | `post_build` runs **even if `build` failed**. Pushing there could publish broken images |
| `secrets-manager:` | Reads the Docker Hub login from AWS Secrets Manager, never stored in the file |
| `KUBECTL_VERSION` | kubectl should be within 1 minor version of the cluster |

**Docker Hub instead of ECR:** in both files, set `REGISTRY=docker.io/srajesh18` and remove the `aws ecr get-login-password` line.

**Not using Docker Hub at all?** Delete the `secrets-manager:` block and the `docker login -u` line from `buildspec-build.yml`. Otherwise the build fails because it can't find the secret.

Store the Docker Hub login in Secrets Manager:
```bash
aws secretsmanager create-secret --name dockerhub \
  --secret-string '{"username":"srajesh18","token":"<DOCKERHUB_TOKEN>"}'
```

Commit:
```bash
git add buildspec-*.yml && git commit -m "Add CodeBuild buildspecs" && git push
```

### 9.3 Connect AWS to GitHub

Console → **Developer Tools → Settings → Connections → Create connection** → GitHub → name `github-conn` → **Install a new app** → choose your repo → Connect.
The status must be **Available**.

### 9.4 Create the 2 CodeBuild projects

Console → **CodeBuild → Create build project**:

| Setting | devops-build | devops-deploy |
|---|---|---|
| Source | (set by CodePipeline later; choose "No source" or GitHub) | same |
| Environment image | Managed image, Amazon Linux or Ubuntu, **Standard**, latest version | same |
| **Privileged** | ✅ **ON** (needed to run `docker build`) | OFF |
| Service role | New service role | New service role |
| Buildspec | Use a buildspec file → name: `buildspec-build.yml` | `buildspec-deploy.yml` |

The console creates 2 IAM roles, usually named `codebuild-devops-build-service-role` and `codebuild-devops-deploy-service-role`. Give them the extra permissions:

```bash
# build role: push to ECR + read the Docker Hub secret
aws iam attach-role-policy --role-name codebuild-devops-build-service-role \
  --policy-arn arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryPowerUser
aws iam put-role-policy --role-name codebuild-devops-build-service-role --policy-name read-dockerhub \
  --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"secretsmanager:GetSecretValue\",\"Resource\":\"arn:aws:secretsmanager:$AWS_REGION:$ACCOUNT_ID:secret:dockerhub*\"}]}"

# deploy role: find the cluster + access inside Kubernetes
aws iam put-role-policy --role-name codebuild-devops-deploy-service-role --policy-name eks-describe \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":"eks:DescribeCluster","Resource":"*"}]}'
aws eks create-access-entry --cluster-name $CLUSTER \
  --principal-arn arn:aws:iam::$ACCOUNT_ID:role/service-role/codebuild-devops-deploy-service-role
aws eks associate-access-policy --cluster-name $CLUSTER \
  --principal-arn arn:aws:iam::$ACCOUNT_ID:role/service-role/codebuild-devops-deploy-service-role \
  --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSClusterAdminPolicy \
  --access-scope type=cluster
```
⚠️ Roles created by the console live under the path **`/service-role/`**. Check the exact ARN with:
`aws iam get-role --role-name codebuild-devops-deploy-service-role --query Role.Arn`

### 9.5 Create the pipeline

Console → **CodePipeline → Create pipeline → Build custom pipeline**:

1. Name `devops-app-pipeline`, type **V2**, new service role.
2. **Source:** GitHub (via GitHub App) → connection `github-conn` → repo → branch `main` → trigger on push. Output artifact: `SourceArtifact`.
3. **Build:** AWS CodeBuild → project `devops-build` → input `SourceArtifact`.
4. **Deploy:** skip for now (you'll add CodeBuild as the deploy step in the next step).
5. Create. The pipeline runs once immediately.

Then **Edit** the pipeline → **Add stage** after Build:
- Stage `Approval` → action provider **Manual approval** (optionally an SNS topic to email you).
- Stage `Deploy` → action provider **AWS CodeBuild** → project `devops-deploy` → input artifact **`SourceArtifact`**.

Save, then **Release change** to run it. Watch the logs: click a stage → **View details** → CodeBuild logs (also stored in CloudWatch Logs).

<div class="pb"></div>

## Step 10: Monitoring Option A: AWS native (CloudWatch)

**What you get from 1 add-on (`amazon-cloudwatch-observability`):**
- **Container Insights:** CPU, memory, network and restarts for the cluster, nodes, pods and services, with ready-made dashboards.
- **Logs:** a Fluent Bit agent sends every container's logs to **CloudWatch Logs**.

### 10.1 Install

```bash
# give the worker nodes permission to send metrics and logs
NODE_ROLE=$(aws eks describe-nodegroup --cluster-name $CLUSTER --nodegroup-name default \
  --query nodegroup.nodeRole --output text | awk -F/ '{print $NF}')
aws iam attach-role-policy --role-name $NODE_ROLE \
  --policy-arn arn:aws:iam::aws:policy/CloudWatchAgentServerPolicy

aws eks create-addon --cluster-name $CLUSTER --addon-name amazon-cloudwatch-observability
kubectl get pods -n amazon-cloudwatch          # cloudwatch-agent + fluent-bit pods Running
```

Optional: EKS **control plane logs** (API calls, audit) for security investigations:
```bash
eksctl utils update-cluster-logging --cluster $CLUSTER --enable-types api,audit,authenticator --approve
```

### 10.2 Where to look

| What | Console location |
|---|---|
| Cluster / node / pod dashboards | CloudWatch → **Insights → Container Insights** |
| App logs | CloudWatch → Logs → Log groups → `/aws/containerinsights/devops-app-eks/application` |
| ALB metrics (requests, 5xx, latency) | CloudWatch → Metrics → **ApplicationELB** |
| RDS metrics (if used) | RDS → database → Monitoring |

**Search your app's logs** (CloudWatch → **Logs Insights** → choose the application log group):
```
fields @timestamp, kubernetes.pod_name, log
| filter kubernetes.namespace_name = "devops-app"
| sort @timestamp desc
| limit 100
```
Errors only:
```
fields @timestamp, kubernetes.pod_name, log
| filter kubernetes.namespace_name = "devops-app" and log like /(?i)error/
| sort @timestamp desc
```

### 10.3 Alerts (email)

```bash
TOPIC_ARN=$(aws sns create-topic --name devops-alerts --query TopicArn --output text)
aws sns subscribe --topic-arn $TOPIC_ARN --protocol email --notification-endpoint <YOUR_EMAIL>
# confirm the subscription in your email inbox!

# Alert 1: nodes are busy (CPU over 80% for 10 minutes)
aws cloudwatch put-metric-alarm --alarm-name eks-node-cpu-high \
  --namespace ContainerInsights --metric-name node_cpu_utilization \
  --dimensions Name=ClusterName,Value=$CLUSTER \
  --statistic Average --period 300 --evaluation-periods 2 --threshold 80 \
  --comparison-operator GreaterThanThreshold --alarm-actions $TOPIC_ARN

# Alert 2: the app returns server errors (5xx) through the ALB
aws elbv2 describe-load-balancers --query 'LoadBalancers[].LoadBalancerArn' --output text
# copy the part after "loadbalancer/", e.g. app/k8s-devopsap-devopsap-123abc/456def
aws cloudwatch put-metric-alarm --alarm-name app-5xx-errors \
  --namespace AWS/ApplicationELB --metric-name HTTPCode_Target_5XX_Count \
  --dimensions Name=LoadBalancer,Value=<app/k8s-.../...> \
  --statistic Sum --period 300 --evaluation-periods 1 --threshold 10 \
  --comparison-operator GreaterThanThreshold --treat-missing-data notBreaching \
  --alarm-actions $TOPIC_ARN
```

**App metrics (`/metrics`) the AWS way:** Container Insights doesn't read your Prometheus metrics by default. AWS's managed options are **Amazon Managed Service for Prometheus** + **Amazon Managed Grafana** (open-source tools that AWS runs for you). For learning, the open-source option below shows the same thing for free.

<div class="pb"></div>

## Step 11: Monitoring Option B: open source (Prometheus + Grafana + Loki)

| Tool | Job |
|---|---|
| **Prometheus** | Collects metrics (numbers over time) by scraping `/metrics` |
| **Alertmanager** | Sends alerts (email, Slack) when a rule fires |
| **Grafana** | Dashboards for metrics and logs |
| **node-exporter, kube-state-metrics** | Metrics about nodes and Kubernetes objects |
| **Loki** | Stores logs (like Prometheus, but for logs) |
| **Fluent Bit** | Collects container logs on each node and sends them to Loki |

### 11.1 Install Prometheus + Grafana + Alertmanager (one Helm chart)

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update
helm install monitoring prometheus-community/kube-prometheus-stack \
  -n monitoring --create-namespace \
  --set prometheus.prometheusSpec.serviceMonitorSelectorNilUsesHelmValues=false \
  --set prometheus.prometheusSpec.ruleSelectorNilUsesHelmValues=false \
  --set grafana.adminPassword='<CHOOSE_A_PASSWORD>'

kubectl -n monitoring get pods
```
**Why the 2 `NilUsesHelmValues=false` flags:** by default, Prometheus only reads ServiceMonitors and rules created by this Helm release. These flags make it also read **yours** from the `devops-app` namespace.

### 11.2 Tell Prometheus to scrape the backend

**File: `monitoring/k8s/servicemonitor.yaml`**
```yaml
apiVersion: monitoring.coreos.com/v1
kind: ServiceMonitor
metadata:
  name: backend
  namespace: devops-app
spec:
  selector:
    matchLabels:
      app: backend          # the label added by service-monitoring.yaml (Step 2.2)
  endpoints:
    - port: http            # the port NAME added by service-monitoring.yaml
      path: /metrics
      interval: 15s
```

### 11.3 Alert rules

**File: `monitoring/k8s/alerts.yaml`**
```yaml
apiVersion: monitoring.coreos.com/v1
kind: PrometheusRule
metadata:
  name: backend-alerts
  namespace: devops-app
spec:
  groups:
    - name: backend
      rules:
        - alert: BackendDown
          expr: sum(up{job="backend"}) == 0 or absent(up{job="backend"})
          for: 2m
          labels: { severity: critical }
          annotations:
            summary: "No backend pod is reachable for 2 minutes"
        - alert: BackendHighErrorRate
          expr: |
            sum(rate(http_request_duration_seconds_count{job="backend",status=~"5.."}[5m]))
              / sum(rate(http_request_duration_seconds_count{job="backend"}[5m])) > 0.05
          for: 5m
          labels: { severity: warning }
          annotations:
            summary: "More than 5% of backend requests fail (5xx)"
        - alert: BackendSlow
          expr: |
            histogram_quantile(0.95,
              sum(rate(http_request_duration_seconds_bucket{job="backend"}[5m])) by (le)) > 1
          for: 10m
          labels: { severity: warning }
          annotations:
            summary: "95% of requests are slower than 1 second"
```

```bash
kubectl apply -f monitoring/k8s/
```

### 11.4 Open the UIs

```bash
kubectl -n monitoring port-forward svc/monitoring-grafana 3000:80
# → http://localhost:3000   user: admin   password: the one you set

kubectl -n monitoring port-forward svc/monitoring-kube-prometheus-prometheus 9090:9090
# → http://localhost:9090 → Status → Targets: "backend" must be UP
```
Grafana already includes many Kubernetes dashboards (Dashboards → Browse → "Kubernetes / Compute Resources / Namespace (Pods)").

**Build an app dashboard** (Dashboards → New → Add visualization → Prometheus):

| Panel | Query |
|---|---|
| Requests per second | `sum(rate(http_request_duration_seconds_count{job="backend"}[1m])) by (route)` |
| Error rate % | `100 * sum(rate(http_request_duration_seconds_count{job="backend",status=~"5.."}[5m])) / sum(rate(http_request_duration_seconds_count{job="backend"}[5m]))` |
| p95 latency (s) | `histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket{job="backend"}[5m])) by (le))` |
| Backend memory | `sum(container_memory_working_set_bytes{namespace="devops-app",container="backend"}) by (pod)` |

### 11.5 Send alerts to Slack (Alertmanager)

**File: `monitoring/alertmanager-values.yaml`**
```yaml
alertmanager:
  config:
    route:
      receiver: slack
      group_by: [alertname]
    receivers:
      - name: slack
        slack_configs:
          - api_url: https://hooks.slack.com/services/<YOUR/WEBHOOK/URL>
            channel: '#alerts'
            send_resolved: true
```
```bash
helm upgrade monitoring prometheus-community/kube-prometheus-stack -n monitoring \
  --reuse-values -f monitoring/alertmanager-values.yaml
```

### 11.6 Logs with Loki + Fluent Bit

**File: `monitoring/loki-values.yaml`** (single-pod Loki, good for learning)
```yaml
deploymentMode: SingleBinary
loki:
  auth_enabled: false
  commonConfig:
    replication_factor: 1
  storage:
    type: filesystem
  schemaConfig:
    configs:
      - from: "2024-04-01"
        store: tsdb
        object_store: filesystem
        schema: v13
        index: { prefix: loki_index_, period: 24h }
singleBinary:
  replicas: 1
read:    { replicas: 0 }
write:   { replicas: 0 }
backend: { replicas: 0 }
chunksCache:  { enabled: false }
resultsCache: { enabled: false }
```

**File: `monitoring/fluent-bit-values.yaml`**
```yaml
config:
  outputs: |
    [OUTPUT]
        Name                   loki
        Match                  kube.*
        Host                   loki-gateway.monitoring.svc.cluster.local
        Port                   80
        Labels                 job=fluent-bit
        Auto_Kubernetes_Labels on
```

```bash
helm repo add grafana https://grafana.github.io/helm-charts
helm repo add fluent https://fluent.github.io/helm-charts
helm repo update
helm install loki grafana/loki -n monitoring -f monitoring/loki-values.yaml
helm install fluent-bit fluent/fluent-bit -n monitoring -f monitoring/fluent-bit-values.yaml
```
Then in Grafana: **Connections → Data sources → Add → Loki** → URL `http://loki-gateway.monitoring.svc.cluster.local` → Save. **Explore** → Loki → query:
```
{namespace="devops-app", container="backend"}
```
(Helm chart values change between versions. If an install fails, check the chart's `values.yaml` with `helm show values grafana/loki`.)

<div class="pb"></div>

## Step 12 (optional): HTTPS and your own domain

**Why:** browsers mark plain HTTP as "Not secure", and passwords or data can be read on the way.

1. Have a domain in **Route 53** (or point your domain's DNS to Route 53).
2. **Request a free certificate** in ACM:
```bash
aws acm request-certificate --domain-name app.<YOUR_DOMAIN> --validation-method DNS
```
   Then ACM console → the certificate → **Create records in Route 53** → wait for the status **Issued**.
3. Add to `k8s/overlays/prod/ingress-alb.yaml`:
```yaml
  annotations:
    alb.ingress.kubernetes.io/scheme: internet-facing
    alb.ingress.kubernetes.io/target-type: ip
    alb.ingress.kubernetes.io/listen-ports: '[{"HTTP":80},{"HTTPS":443}]'
    alb.ingress.kubernetes.io/ssl-redirect: '443'
    alb.ingress.kubernetes.io/certificate-arn: <CERTIFICATE_ARN>
spec:
  rules:
    - host: app.<YOUR_DOMAIN>
      http: ...
```
4. Route 53 → your hosted zone → Create record `app` → **Alias** → Application Load Balancer → choose the ALB.
   (Open-source alternative: **ExternalDNS** creates these DNS records automatically from the Ingress.)

<div class="pb"></div>

## Step 13: Day-2 operations (running it every day)

### Deploy a new version
Change code → `git push` → the pipeline tests, builds, pushes and deploys. Approve when asked.

### See what's running
```bash
kubectl -n devops-app get pods -o wide
kubectl -n devops-app get deploy backend -o jsonpath='{.spec.template.spec.containers[0].image}'
kubectl -n devops-app rollout history deploy/backend
```

### Roll back
```bash
# fastest: go back to the previous version
kubectl -n devops-app rollout undo deploy/backend
# or deploy a specific older commit's image
kubectl -n devops-app set image deploy/backend backend=docker.io/srajesh18/devops-backend:<OLD_SHA>
```
⚠️ The next pipeline run deploys the newest commit again. For a permanent fix, use `git revert` and push.

### Scale
```bash
kubectl -n devops-app scale deploy/frontend --replicas=3     # by hand
kubectl -n devops-app get hpa                                # backend scales automatically (2–5 pods)
eksctl scale nodegroup --cluster $CLUSTER --name default --nodes 3   # more servers
```

### Debug
```bash
kubectl -n devops-app describe pod <pod>          # read "Events" at the bottom
kubectl -n devops-app logs <pod> --previous       # logs of the container that crashed
kubectl -n devops-app exec -it deploy/backend -- sh
kubectl -n devops-app get events --sort-by=.lastTimestamp
kubectl top pods -n devops-app
```

### Backups (in-cluster Postgres)
```bash
kubectl -n devops-app exec postgres-0 -- pg_dump -U app appdb > backup-$(date +%F).sql
# restore:
kubectl -n devops-app exec -i postgres-0 -- psql -U app appdb < backup-2026-01-01.sql
```
(With RDS, backups are automatic: `--backup-retention-period 7`.)

<div class="pb"></div>

## Step 14: Production checklist

What real companies add, and why:

| Area | Add | Why |
|---|---|---|
| **Database** | RDS Multi-AZ, automated backups | Survives a zone failure; no data loss |
| **Secrets** | Secrets Manager + External Secrets (Step 6) | No passwords in Git |
| **Migrations** | Run DB migrations as a Kubernetes **Job** before the rollout | Today every backend pod runs `CREATE TABLE` at startup. Two pods starting together can race, and one may crash once |
| **Availability** | `PodDisruptionBudget` (minAvailable: 1) for backend and frontend | Node upgrades never take all pods down at once |
| **Spread** | `topologySpreadConstraints` across zones | One zone failing doesn't take the app down |
| **Node scaling** | **Karpenter** or Cluster Autoscaler | Adds and removes servers automatically |
| **Security** | NetworkPolicies (only the backend may reach Postgres) | Limits damage if a pod is hacked |
| **Security** | Image scanning blocks the pipeline (Trivy, ECR scan) | No known critical vulnerabilities in production |
| **Security** | Least-privilege IAM and access entries (not cluster admin) | A leaked pipeline role can do less damage |
| **HTTPS** | ACM certificate on the ALB (Step 12) | Encrypted traffic |
| **WAF** | AWS WAF on the ALB | Blocks common web attacks |
| **Environments** | `overlays/dev`, `overlays/staging`, `overlays/prod` | Test changes before production |
| **GitOps** | **Argo CD** or Flux | The cluster pulls the desired state from Git. Easy rollback, and you can see any drift |
| **Releases** | Argo Rollouts (canary / blue-green) | Send 10% of users to the new version first |
| **Cost** | Budgets, Spot nodes for non-critical work, delete idle environments | Avoid surprise bills |
| **Infrastructure as Code** | Terraform / CloudFormation / eksctl files in Git | Recreate everything the same way |

<div class="pb"></div>

## Step 15: Clean up (stop paying!)

⚠️ **Order matters.** Load balancers and disks created *by Kubernetes* must be deleted *by Kubernetes* first. Otherwise they stay behind, block the VPC deletion and keep costing money.

```bash
# 1. App (deletes the ALB and the Postgres EBS disk)
kubectl delete -k k8s/overlays/prod        # or k8s/overlays/prod-rds
kubectl get ingress -A                     # wait until empty (~2 min)

# 2. Helm apps
helm uninstall monitoring loki fluent-bit -n monitoring 2>/dev/null
helm uninstall external-secrets -n external-secrets 2>/dev/null
helm uninstall aws-load-balancer-controller -n kube-system
kubectl delete pvc --all -n monitoring

# 3. RDS (if created)
aws rds delete-db-instance --db-instance-identifier devops-app-db --skip-final-snapshot
aws rds wait db-instance-deleted --db-instance-identifier devops-app-db
aws rds delete-db-subnet-group --db-subnet-group-name devops-app-db
aws ec2 delete-security-group --group-id $DB_SG

# 4. The cluster (VPC, NAT, nodes)  ~10–15 min
eksctl delete cluster -f eks/cluster.yaml

# 5. Registry, pipeline, alarms (if created)
aws ecr delete-repository --repository-name devops-backend  --force
aws ecr delete-repository --repository-name devops-frontend --force
aws codepipeline delete-pipeline --name devops-app-pipeline
aws codebuild delete-project --name devops-build
aws codebuild delete-project --name devops-deploy
aws cloudwatch delete-alarms --alarm-names eks-node-cpu-high app-5xx-errors
aws logs describe-log-groups --log-group-name-prefix /aws/containerinsights --query 'logGroups[].logGroupName'
#   delete them: aws logs delete-log-group --log-group-name <name>
```

**Check the next day:** Billing → Bills, and EC2 → Load Balancers / Volumes / NAT Gateways should be empty.

**Keep (free or almost free):** IAM roles/policies, the GitHub OIDC provider, Docker Hub images, the budget. They make the next practice session faster. To practice again, start from **Step 4**.

<div class="pb"></div>

## Appendix A: Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Pod `CrashLoopBackOff`, log says `exec format error` | ARM image built on a Mac | Rebuild with `--platform linux/amd64` |
| `ErrImagePull` / `ImagePullBackOff` | Wrong image name/tag, private Docker Hub repo, or the tag doesn't exist | `kubectl kustomize k8s/overlays/prod \| grep image:`; check the registry; make the repo public or add an imagePullSecret |
| `postgres-0` stays `Pending` | No disk could be created | `kubectl get sc` (a default is needed, Step 5.1); EBS CSI add-on installed? (`kubectl get pods -n kube-system \| grep ebs`) |
| Backend logs `DB not ready` again and again | Postgres not running, or a wrong `DATABASE_URL` | Fix Postgres first; `kubectl exec deploy/backend -- printenv DATABASE_URL` |
| `password authentication failed` | The Secret changed after Postgres was first created | Postgres keeps the old password on its disk. Reset it in psql, or delete the PVC (**loses data**) |
| `no encryption` / `self-signed certificate` (RDS) | SSL not configured | Step 6.1 part 3 (certificate in the image) + `sslmode=verify-full&sslrootcert=...` |
| Ingress has no ADDRESS | LB controller not running, or no subnet tags | `kubectl -n kube-system logs deploy/aws-load-balancer-controller` |
| ALB returns **503** on `/api` | Targets unhealthy: health check path is `/` | Step 2.2 `service-healthchecks.yaml` |
| ALB returns **504** | Pods are slow or unreachable | Check pod readiness and the security groups |
| HPA shows `<unknown>` | metrics-server missing | Step 5.2 |
| Pipeline: `You must be logged in to the server (Unauthorized)` | The pipeline role has no EKS access entry | Step 8.2 part 3 / Step 9.4 |
| Pipeline: `AccessDenied ... ecr:...` | The role can't push to ECR | Attach `AmazonEC2ContainerRegistryPowerUser` |
| Pipeline: `toomanyrequests` from Docker Hub | Anonymous pull limit | Log in to Docker Hub in the pipeline or use `public.ecr.aws/docker/library/...` images |
| CodeBuild: `Cannot connect to the Docker daemon` | Privileged mode is off | CodeBuild project → Environment → Privileged ON |
| `eksctl delete cluster` fails on the VPC | An ALB or ENI is left behind | Delete the Ingress first (Step 15 order), then retry |

**The 3 debugging commands that solve most problems:**
```bash
kubectl -n devops-app get pods
kubectl -n devops-app describe pod <name>     # Events at the bottom
kubectl -n devops-app logs <name> --previous
```

## Appendix B: Approximate cost (ap-south-1)

| Resource | ~ per hour | ~ per day |
|---|---|---|
| EKS control plane | $0.10 | $2.40 |
| 2× t3.medium nodes | $0.09 | $2.15 |
| NAT gateway (+ data) | $0.06 | $1.40 |
| Application Load Balancer | $0.03 | $0.60 |
| RDS db.t4g.micro (if used) | $0.02–0.03 | $0.60 |
| EBS disks, ECR storage, CloudWatch logs | small | $0.20–0.50 |
| **Total** | | **≈ $7–9 / day** |

Prices change, so check the AWS Pricing Calculator. **EKS is not in the free tier.** Delete the cluster after every practice session.

## Appendix C: Glossary

| Term | Meaning |
|---|---|
| **ALB** | Application Load Balancer: AWS's HTTP load balancer; routes by URL path |
| **CI / CD** | Continuous Integration (test every change) / Continuous Delivery or Deployment (release it automatically) |
| **Container image** | A packaged app + everything it needs to run |
| **Registry** | An online store for images (ECR, Docker Hub, GHCR) |
| **EKS** | Elastic Kubernetes Service: Kubernetes managed by AWS |
| **Node / node group** | A server (EC2) that runs pods / a group of identical servers |
| **Pod** | The smallest unit in Kubernetes: one or more containers |
| **Deployment / StatefulSet** | Keep N pods running / the same for apps with data, each pod keeping its own disk |
| **Service** | A fixed name + load balancing for a group of pods |
| **Ingress** | HTTP routing from outside into Services |
| **HPA** | Horizontal Pod Autoscaler: adds or removes pods based on CPU |
| **PVC / StorageClass** | A request for a disk / what type of disk to create |
| **Kustomize base / overlay** | The shared files / the differences per environment |
| **Helm chart** | A ready-made package of Kubernetes files you can install |
| **IAM role** | A set of AWS permissions that a service or person can "assume" |
| **OIDC** | A way to log in with a temporary token instead of stored passwords |
| **IRSA** | IAM Roles for Service Accounts: gives one pod its own AWS permissions |
| **Access entry** | Gives an IAM role permissions inside the EKS cluster |
| **Liveness / readiness probe** | "Restart me if stuck" / "don't send me traffic until I'm ready" |
| **Rolling update** | Replace pods a few at a time, with no downtime |
| **Smoke test** | A quick end-to-end check that the main path works |
| **Container Insights** | CloudWatch's metrics and dashboards for containers |
| **ServiceMonitor** | Tells Prometheus which Services to scrape |

## Appendix D: The complete path in one page

```
PART 1  (free, on your Mac)
  make install → make dev-db / dev-backend / dev-frontend   (develop)
  make up → make smoke                                        (Docker)
  make monitoring                                             (Prometheus/Grafana)
  minikube start → make k8s-images → make k8s-up              (Kubernetes)
  git push to GitHub

PART 2  (AWS, costs money)
  1  AWS account: MFA, admin user, budget, aws configure
  2  Production files: k8s/base + k8s/overlays/prod, eks/*.yaml   ✅ already in the project
  3  Registry:  ECR (create repos)  or  Docker Hub (token, public repos)
  4  eksctl create cluster -f eks/cluster.yaml
  5  StorageClass, metrics-server, AWS Load Balancer Controller
  6  Database: in-cluster (default)  or  RDS + Secrets Manager + External Secrets
  7  kubectl apply -k k8s/overlays/prod → get ALB address → smoke test
  8  Pipeline A: GitHub Actions (OIDC role + access entry + secrets; cicd.yml ✅ already in the project)
  9  Pipeline B: CodePipeline + 2 CodeBuild projects + buildspecs
 10  Monitoring A: CloudWatch add-on + alarms
 11  Monitoring B: kube-prometheus-stack + ServiceMonitor + rules + Loki
 12  HTTPS: ACM + Route 53
 13  Operate: deploy, roll back, scale, debug, back up
 14  Harden: checklist
 15  CLEAN UP in the right order
```
