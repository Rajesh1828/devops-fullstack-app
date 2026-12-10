# DevOps Full-Stack App: From Step 0 to Production on Amazon EKS

**Project guide • 10 December 2026**

This guide uses the repository in `devops-fullstack-app/`: React 19 + Vite frontend, Express 5 + TypeScript API, PostgreSQL, Docker, Kubernetes/Kustomize, and Prometheus/Grafana. It starts from a developer laptop and ends with a production-shaped AWS deployment, automated delivery, observability, rollback, and teardown.

> The AWS console and service capabilities change. Before running commands, select a currently supported EKS Kubernetes version and compatible add-on/controller versions for your region. The commands deliberately discover a compatible EKS version instead of pinning a stale one. AWS resources incur charges; destroy practice resources when finished.

## 1. The decisions in one minute

| Question | Recommended for this project | Why |
|---|---|---|
| CI/CD | GitHub Actions with AWS OIDC | The source is in GitHub; no long-lived AWS access key in GitHub secrets. One workflow can test, scan, build, push, and deploy. |
| AWS-native alternative | CodePipeline + CodeBuild, optionally the CodePipeline EKS deploy action | AWS manages pipeline/build execution and IAM. This is a good fit when the organization standardizes on AWS. EKS deploy action is a V2 pipeline feature. |
| Image registry | Amazon ECR | Private by default in your AWS account, IAM integrated, close to EKS, lifecycle/scanning support. |
| Public alternative | Docker Hub | Familiar and easy for public images, but private pulls require credentials and rate/plan limits matter. Use ECR for this AWS-hosted app. |
| Kubernetes | EKS managed control plane + managed node group | AWS runs the control plane; you still operate workloads, nodes, add-ons, capacity, security, and upgrades. |
| Database | Amazon RDS for PostgreSQL, Multi-AZ for production | Persistent managed database, backups, patching options, and independent lifecycle from pods. Do not use the project’s single-replica in-cluster Postgres StatefulSet for production data. |
| Public entry | AWS Load Balancer Controller + ALB Ingress + ACM TLS | ALB is an AWS-managed HTTP(S) edge and routes `/api` and `/` to Kubernetes Services. |
| Secrets | AWS Secrets Manager + EKS Pod Identity/IRSA, CSI provider or External Secrets | Keep credentials out of Git and image layers. Scope access to the backend workload. |
| Deploy definition | Kustomize overlays (already in repo) or Helm | Kustomize is already used here and works well for a small app. Use immutable Git SHA image tags. |

**Pipeline terminology:** CI means test/build/scan. CD means changing the running environment. CodePipeline is a pipeline orchestrator, CodeBuild runs commands/builds, and ECR stores images. CodeDeploy is not the default EKS deployment engine; use Kubernetes/Helm/Kustomize with CodeBuild or CodePipeline’s EKS deploy action. AWS documents that EKS action as a V2 pipeline action and it can deploy Helm or Kubernetes configuration. [AWS CodePipeline EKS tutorial](https://docs.aws.amazon.com/codepipeline/latest/userguide/tutorials-eks-deploy.html)

## 2. What we are deploying

```text
Developer -> GitHub Pull Request -> CI checks
                              merge to main
                   build/test/scan frontend + API images
                        push immutable tags to ECR
                             deploy to EKS

Browser -> Route 53 DNS -> ACM HTTPS -> ALB (AWS Load Balancer Controller)
                                           | / -> frontend Service -> nginx Pods
                                           | /api -> backend Service -> API Pods
                                                                  | -> RDS PostgreSQL
EKS nodes pull images from ECR using node IAM role
Backend reads DB secret from Secrets Manager using workload IAM identity
Metrics/logs -> Prometheus/Grafana or AWS CloudWatch/Managed Prometheus
```

The frontend nginx config already proxies `/api/` to service `backend:4000`, and serves the SPA on port 8080. In Kubernetes the frontend Service resolves `backend` inside the namespace, so the same proxy works. The current Ingress uses `ingressClassName: nginx`; for AWS ALB, replace it with an ALB Ingress definition and install AWS Load Balancer Controller.

## 3. Step 0 — account, repo, prerequisites

Use a non-root IAM Identity Center/federated administrator for initial setup, MFA, and a dedicated AWS account for practice. Choose one region and keep EKS, ECR, RDS, and pipeline resources there. The existing optional workflow uses `ap-south-1`; substitute your region consistently.

Install locally: Git, Node.js 24 (match Docker and CI), npm, Docker, AWS CLI v2, `kubectl`, `eksctl`, `helm`, and optionally `kustomize`. Configure short-lived AWS credentials (for example AWS IAM Identity Center):

```bash
aws configure sso
aws sso login --profile devops
export AWS_PROFILE=devops
export AWS_REGION=ap-south-1
aws sts get-caller-identity
```

Do not commit `.env`, kubeconfigs, AWS credentials, database passwords, or generated secrets. The repo `.gitignore` ignores `.env`; keep that protection. GitHub Actions must use OIDC, not `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` repository secrets.

## 4. Step 1 — understand and run the app locally

The source of truth is `backend/src` and `frontend/src`. The backend has `/health` (process liveness), `/ready` (database readiness), `/metrics` (Prometheus), and `/api/tasks`. `server.ts` waits for Postgres, creates the task table, then listens. The frontend calls `/api` and nginx proxies it to the API.

```bash
cd devops-fullstack-app
cp .env.example .env
make install
make dev-db
```

In two terminals, run `make dev-backend` and `make dev-frontend`. Open `http://localhost:5173`; API health is `http://localhost:4000/health`. Then run `make test` as a local quality check. Do not put production credentials in this local `.env`.

## 5. Step 2 — containerize and prove the stack

The existing Dockerfiles use a build stage and a smaller runtime stage; the backend runs as the non-root `node` user and frontend uses unprivileged nginx. Compose starts Postgres, API, and frontend with health checks.

```bash
make up
make smoke
docker compose ps
docker compose logs --tail=100
make down
```

For production, keep image tags immutable (`<git-sha>`), scan images, avoid putting secrets in Docker build args or layers, and rebuild from lockfiles (`npm ci`). Consider pinning base images by digest and reviewing Dependabot/Renovate updates.

## 6. Step 3 — AWS foundation and EKS cluster

### 6.1 Create the cluster with eksctl

`eksctl` creates the EKS control plane, VPC/subnets, and managed node group. This starter config has two private worker nodes across multiple AZs and enables OIDC. Choose instance type/capacity based on workload and budget; `t3.medium` is a learning baseline, not a sizing promise. For a strict production environment, use a reviewed VPC design, private API endpoint, controlled egress/NAT or VPC endpoints, organization guardrails, and infrastructure as code (eksctl config, Terraform/OpenTofu, or CDK).

```yaml
# cluster.yaml
apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig
metadata:
  name: devops-app-eks
  region: ap-south-1
  # Omit version to let eksctl select the current default, then record it.
iam:
  withOIDC: true
vpc:
  nat:
    gateway: HighlyAvailable
managedNodeGroups:
  - name: app-workers
    instanceType: t3.medium
    minSize: 2
    desiredCapacity: 2
    maxSize: 4
    privateNetworking: true
    volumeSize: 30
```

```bash
eksctl create cluster -f cluster.yaml
aws eks update-kubeconfig --region "$AWS_REGION" --name devops-app-eks
kubectl get nodes -o wide
kubectl get pods -A
aws eks describe-cluster --name devops-app-eks --region "$AWS_REGION" \
  --query 'cluster.version' --output text
```

EKS charges for the control plane and AWS resources. Node EC2, NAT gateways, load balancers, EBS, RDS, logs, and data transfer are separate cost drivers. Use AWS Cost Explorer/Budgets and delete practice clusters. AWS recommends private subnets where possible. [EKS cluster creation](https://docs.aws.amazon.com/eks/latest/userguide/create-cluster.html) [eksctl cluster config](https://docs.aws.amazon.com/eks/latest/eksctl/creating-and-managing-clusters.html)

### 6.2 Install required cluster add-ons

Confirm the VPC CNI, CoreDNS, kube-proxy, and EBS CSI driver are healthy. EKS managed add-ons are preferable for AWS-supported components. EBS CSI is needed for Kubernetes PVC-backed volumes; the production database will be RDS, but other stateful workloads may need it. Use the compatible add-on version for the cluster’s Kubernetes version.

```bash
aws eks list-addons --cluster-name devops-app-eks --region "$AWS_REGION"
kubectl -n kube-system get pods
```

Install AWS Load Balancer Controller following its current AWS setup guide: create/associate the cluster OIDC provider, create the controller IAM policy, bind a narrowly scoped IAM role to its service account (IRSA or supported Pod Identity method), and install the compatible Helm chart. Do not grant the controller administrator permissions. [EKS load balancing guidance](https://docs.aws.amazon.com/eks/latest/best-practices/load-balancing.html)

### 6.3 Set up cluster access

Use EKS access entries and Kubernetes access policies/RBAC for human and automation roles. Give the deployment role access only to the target namespace/resources it deploys. Avoid sharing an admin kubeconfig or using long-lived IAM user keys. [EKS access entries](https://docs.aws.amazon.com/eks/latest/userguide/creating-access-entries.html)

## 7. Step 4 — create ECR repositories and push a test image

Create one private repository per service. ECR authenticates through IAM; EKS worker node roles need pull access. CI needs push access. Enable tag immutability and image scanning in repository settings or create repositories with these settings in IaC.

```bash
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
BACKEND_REPO=devops-backend
FRONTEND_REPO=devops-frontend
for repo in "$BACKEND_REPO" "$FRONTEND_REPO"; do
  aws ecr create-repository --repository-name "$repo" \
    --image-tag-mutability IMMUTABLE \
    --image-scanning-configuration scanOnPush=true \
    --region "$AWS_REGION"
done
REGISTRY="$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com"
aws ecr get-login-password --region "$AWS_REGION" | \
  docker login --username AWS --password-stdin "$REGISTRY"
docker build -t "$REGISTRY/$BACKEND_REPO:manual-test" ./backend
docker push "$REGISTRY/$BACKEND_REPO:manual-test"
```

For the real pipeline, use the full commit SHA as tag, never overwrite it. Optionally also publish a human-friendly branch tag, but deploy by SHA or image digest. Configure ECR lifecycle policies to expire old untagged/obsolete images only after a retention period. ECR keeps images in your AWS account, while Docker Hub is an independent service and may need Kubernetes pull secrets for private repositories.

## 8. Step 5 — move Postgres to Amazon RDS

### 8.1 Why not keep the checked-in Postgres StatefulSet?

`k8s/02-postgres.yaml` is a single replica and creates a small PVC. It is useful for learning Kubernetes persistence. Production database availability, patching, backups, point-in-time recovery, encryption, monitoring, failover, and capacity should be managed independently of application pods. Use RDS for PostgreSQL (Multi-AZ for production), private subnets, encryption at rest, automated backups, deletion protection, and TLS in transit. Aurora PostgreSQL is another option where its feature/cost profile is justified.

Create a DB subnet group across at least two private AZ subnets. Create a security group whose inbound TCP 5432 source is the EKS worker/pod security group (not `0.0.0.0/0`). Create an RDS instance with public access disabled. Store its password in Secrets Manager; do not use the sample `app_password`.

Example CLI shape (fill in real subnet/security-group IDs; use an approved engine version and instance class in your region):

```bash
aws rds create-db-subnet-group \
  --db-subnet-group-name devops-app-db-subnets \
  --db-subnet-group-description 'Private subnets for devops app RDS' \
  --subnet-ids subnet-aaaa subnet-bbbb --region "$AWS_REGION"

# Create the RDS security group in the EKS VPC, then allow 5432 ONLY from
# the EKS node/pod security group (replace sg- values).
aws ec2 authorize-security-group-ingress --group-id sg-RDS \
  --protocol tcp --port 5432 --source-group sg-EKS-WORKERS --region "$AWS_REGION"

aws rds create-db-instance \
  --db-instance-identifier devops-app-postgres \
  --engine postgres --db-instance-class db.t4g.medium \
  --allocated-storage 20 --storage-type gp3 --storage-encrypted \
  --master-username appadmin --manage-master-user-password \
  --db-name appdb --db-subnet-group-name devops-app-db-subnets \
  --vpc-security-group-ids sg-RDS --no-publicly-accessible \
  --backup-retention-period 7 --deletion-protection \
  --region "$AWS_REGION"
```

This is a starting command, not a universal production sizing recommendation. Set Multi-AZ, maintenance window, backup retention, log exports, parameter group, and alarms according to the availability/recovery target. `--manage-master-user-password` lets RDS manage the master credential in Secrets Manager; for an app, create a separate least-privilege DB user instead of giving the application the master account. Verify DNS/network reachability from a temporary pod before deployment.

### 8.2 Store and mount the application secret

Create a Secrets Manager secret containing JSON fields such as `username`, `password`, and `host`. Grant only the backend service account identity permission to read that secret ARN. Install AWS Secrets and Configuration Provider (ASCP) for Secrets Store CSI Driver or External Secrets Operator. AWS documents both IRSA and EKS Pod Identity; CSI mounts secrets as files, while External Secrets can sync to a Kubernetes Secret. [Secrets Manager with EKS](https://docs.aws.amazon.com/secretsmanager/latest/userguide/integrate_eks.html)

Example Kubernetes shape for CSI (replace secret ARN/region and use the supported identity setup; CSI mount files and adapt the app to read the mounted secret, or enable sync-to-Secret if env vars are required):

```yaml
apiVersion: secrets-store.csi.x-k8s.io/v1
kind: SecretProviderClass
metadata:
  name: app-db
  namespace: devops-app
spec:
  provider: aws
  parameters:
    region: ap-south-1
    objects: |
      - objectName: "devops-app/prod/database"
        objectType: "secretsmanager"
        jmesPath:
          - path: username
            objectAlias: username
          - path: password
            objectAlias: password
          - path: host
            objectAlias: host
```

The application currently expects `DATABASE_URL`. Either update configuration to read mounted secret files and build the connection string, or use External Secrets to sync to a Kubernetes Secret and map `DATABASE_URL` with `valueFrom.secretKeyRef`. Avoid logging it. Keep `k8s/01-postgres-secret.yaml` only for local learning; remove it from production overlays. Rotate credentials and test rotation behavior.

## 9. Step 6 — make production Kubernetes configuration

Create `k8s/overlays/prod/` with a Kustomization that reuses namespace, backend and frontend resources, while excluding local Postgres and sample secret. Add patches for replicas, resource requests/limits, ALB ingress, secret references, image tags, and production environment. Keep a separate dev/staging overlay to verify releases before prod.

Key changes from current `k8s/` manifests:

1. Remove `02-postgres.yaml` and `01-postgres-secret.yaml` from production resources.
2. Set `DATABASE_URL` from the real secret provider; use a TLS-enforced RDS endpoint.
3. Change image names from local placeholders to ECR and deploy immutable SHA tags/digests.
4. Keep readiness/liveness probes and resource requests/limits. Add startup probes if initialization needs more time.
5. Add PodDisruptionBudget, topology spread/anti-affinity across AZs, security context (non-root, read-only root filesystem where possible, drop capabilities), and autoscaling after metrics are available.
6. Replace nginx Ingress with ALB Ingress. Attach ACM certificate, redirect HTTP to HTTPS, use a real Route 53 hostname, and restrict admin paths if any.
7. Run schema migrations as a one-off Kubernetes Job/release step before rollout. The current `server.ts` runs migration on every replica startup; move schema changes to a controlled migration command before production because concurrent replicas can race during more complex migrations.

Example ALB Ingress (ALB controller must be installed; replace domain and ACM ARN):

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: devops-app
  namespace: devops-app
  annotations:
    alb.ingress.kubernetes.io/scheme: internet-facing
    alb.ingress.kubernetes.io/target-type: ip
    alb.ingress.kubernetes.io/listen-ports: '[{"HTTP":80},{"HTTPS":443}]'
    alb.ingress.kubernetes.io/ssl-redirect: '443'
    alb.ingress.kubernetes.io/certificate-arn: arn:aws:acm:REGION:ACCOUNT:certificate/ID
spec:
  ingressClassName: alb
  rules:
    - host: app.example.com
      http:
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

The backend service target group health check must match `/ready`; frontend can use `/healthz`. Verify controller annotations/version against AWS docs for your controller release.

Example overlay image mapping:

```yaml
# k8s/overlays/prod/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: devops-app
resources:
  - ../../00-namespace.yaml
  - ../../03-backend.yaml
  - ../../04-frontend.yaml
  - ingress.yaml
images:
  - name: devops-backend
    newName: 123456789012.dkr.ecr.ap-south-1.amazonaws.com/devops-backend
    newTag: REPLACED_BY_PIPELINE
  - name: devops-frontend
    newName: 123456789012.dkr.ecr.ap-south-1.amazonaws.com/devops-frontend
    newTag: REPLACED_BY_PIPELINE
```

Validate the rendered manifest before applying: `kubectl kustomize k8s/overlays/prod`. Use a real secret mechanism in the overlay; do not commit credentials in a YAML Secret.

## 10. Step 7 — CI/CD option A: GitHub Actions + ECR (recommended here)

### 10.1 Configure GitHub OIDC trust

In AWS IAM, create an OIDC provider for `https://token.actions.githubusercontent.com` if not already present. Create a deploy role whose trust policy restricts `aud` to `sts.amazonaws.com` and `sub` to your exact GitHub organization/repository and protected branch or environment. Example trust-policy conditions (replace owner/repo):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": {"Federated": "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"},
    "Action": "sts:AssumeRoleWithWebIdentity",
    "Condition": {
      "StringEquals": {"token.actions.githubusercontent.com:aud": "sts.amazonaws.com"},
      "StringLike": {"token.actions.githubusercontent.com:sub": "repo:OWNER/devops-fullstack-app:ref:refs/heads/main"}
    }
  }]
}
```

Grant this role only needed ECR push actions for the two repositories and EKS describe-cluster. For Kubernetes access, create an EKS access entry for this role and associate the least-privilege access policy or bind Kubernetes RBAC to a namespace-scoped group. Do not attach `AdministratorAccess`. Protect the GitHub `production` environment with reviewers/branch restrictions for production deployment.

### 10.2 Workflow

Replace or adapt `.github/workflows/ci.yml` and `.github/workflows/deploy-eks.yml`. The existing CI already runs backend checks, frontend build, Compose integration, pushes GHCR images and scans them; change registry login/tag to ECR and deploy automatically only after successful CI (or use a protected environment). Keep the test and scan stages before deployment.

Core workflow example (the file can be expanded with the existing backend/frontend/integration jobs; versions of third-party actions should be pinned to reviewed commit SHAs in a hardened production repo):

```yaml
name: build-and-deploy
on:
  push:
    branches: [main]
permissions:
  contents: read
  id-token: write
env:
  AWS_REGION: ap-south-1
  EKS_CLUSTER: devops-app-eks
jobs:
  build:
    runs-on: ubuntu-latest
    permissions: { contents: read, id-token: write }
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${{ env.AWS_REGION }}
      - uses: aws-actions/amazon-ecr-login@v2
        id: ecr
      - uses: docker/setup-buildx-action@v3
      - name: Build and push both immutable images
        env:
          REGISTRY: ${{ steps.ecr.outputs.registry }}
          SHA: ${{ github.sha }}
        run: |
          docker buildx build --push -t "$REGISTRY/devops-backend:$SHA" ./backend
          docker buildx build --push -t "$REGISTRY/devops-frontend:$SHA" ./frontend
      # Insert Trivy or ECR enhanced scanning policy here; fail on the chosen threshold.
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment: production
    permissions: { contents: read, id-token: write }
    steps:
      - uses: actions/checkout@v4
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: ${{ secrets.AWS_DEPLOY_ROLE_ARN }}
          aws-region: ${{ env.AWS_REGION }}
      - uses: azure/setup-kubectl@v4
      - run: aws eks update-kubeconfig --name "$EKS_CLUSTER" --region "$AWS_REGION"
      - name: Render immutable image refs
        run: |
          kustomize edit set image \
            devops-backend="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com/devops-backend:$GITHUB_SHA" \
            devops-frontend="$ACCOUNT.dkr.ecr.$AWS_REGION.amazonaws.com/devops-frontend:$GITHUB_SHA"
        env:
          ACCOUNT: ${{ secrets.AWS_ACCOUNT_ID }}
        working-directory: k8s/overlays/prod
      - run: kubectl apply -k k8s/overlays/prod
      - run: kubectl -n devops-app rollout status deploy/backend --timeout=5m
      - run: kubectl -n devops-app rollout status deploy/frontend --timeout=5m
      - run: ./scripts/smoke-test.sh https://app.example.com
```

Adjust the example before copying: add the actual test/integration jobs as `needs`; supply the production DNS; install a known `kustomize` version (or use `kubectl apply -k` with Kustomize image substitutions generated into a temporary overlay); ensure both jobs have ECR push permissions only where needed; and use a per-environment role. The snippet uses a GitHub secret only for the role ARN/account ID, not AWS keys. In the current repository, `kustomize edit set image` needs the image name matching the Kustomization `images` entries; test/render the resulting manifests in CI before rollout.

GitOps alternative: CI builds/scans/pushes to ECR and updates a deployment repo; Argo CD or Flux running in the cluster reconciles manifests. This separates build credentials from cluster credentials and gives a clear desired-state history. It adds an operator/controller to maintain.

## 11. Step 8 — CI/CD option B: AWS CodePipeline + CodeBuild

Choose this if the team wants AWS-managed orchestration and build workers. A common flow is GitHub Connection/CodeStar source -> CodeBuild test/build/scan/push to ECR -> approval -> CodePipeline EKS deploy action (Helm/Kubernetes) or CodeBuild running `kubectl`/Helm. Configure CodeBuild role for ECR push; configure the pipeline deploy role/access entry for the cluster; keep roles least privilege. Store artifacts in the CodePipeline S3 artifact bucket with encryption and lifecycle policy.

Console setup outline:

1. Create a GitHub connection in Developer Tools Settings and authorize the intended repository.
2. Create a CodeBuild project using that source, a Linux image, privileged mode for Docker builds, and a service role scoped to ECR push plus logs/artifacts. Add the same backend tests, frontend build, integration test, and image scan gates used by the GitHub Actions path.
3. Create a V2 CodePipeline with stages Source (GitHub connection), Build (CodeBuild project), optional Manual approval for production, and Deploy (Amazon EKS). Select Helm if the repository has a Helm chart; otherwise select Kubernetes manifest deployment and map its deployment files/image substitutions as described by the current console wizard.
4. Give the pipeline role an EKS access entry and only the namespace-level Kubernetes permissions required. If using a private cluster, verify the deploy action's documented connectivity requirements; for a CodeBuild `kubectl` deployment, run the project in the VPC/subnets that can reach the private EKS API.
5. Enable failure notifications, artifact bucket encryption/retention, CloudWatch logs, and a rollback/redeploy path. Start with a staging environment.

The current repository has Kustomize YAML and no Helm chart. For the cleanest AWS-native path, either add a Helm chart and use the managed EKS deploy action, or use a VPC-connected CodeBuild deploy stage to run `kubectl apply -k k8s/overlays/prod` plus rollout checks. The EKS action avoids writing your own deploy shell, but its exact input fields and V2 pipeline constraints should be followed from the current AWS tutorial. CodePipeline does not remove the need for ECR, IAM, cluster access, network access, tests, or rollout verification.

AWS's EKS deploy action is available only for V2 pipelines and can deploy a Helm chart or Kubernetes manifests. An alternative is a CodeBuild project inside/connected to the cluster VPC running `aws eks update-kubeconfig`, `kubectl apply`, and rollout checks. For a private-only EKS API, a public hosted GitHub runner cannot reach the Kubernetes endpoint; use a self-hosted runner in the VPC or CodeBuild in the VPC. [AWS CodePipeline EKS tutorial](https://docs.aws.amazon.com/codepipeline/latest/userguide/tutorials-eks-deploy.html)

| | GitHub Actions | CodePipeline + CodeBuild |
|---|---|---|
| Source integration | Native GitHub triggers/PR checks | GitHub connection or mirrored source |
| Credentials | OIDC role assumption | AWS service roles |
| Runner/build | GitHub-hosted or self-hosted | CodeBuild managed or VPC build |
| Best fit | GitHub-centric repo, familiar PR workflow | AWS-centered operations/compliance |
| Cluster access | Hosted runner can deploy only if endpoint reachable; private cluster needs VPC runner | VPC CodeBuild can reach private cluster |
| Cost model | Included minutes/plan plus AWS resources | AWS pipeline/build charges plus AWS resources |

Do not run both pipelines as independent writers to production. Pick one release authority, or clearly assign environments/stages to each.

## 12. Step 9 — DNS, TLS, and ingress verification

Request/validate an ACM certificate in the same AWS region as the ALB. Create a Route 53 alias record to the ALB after it appears. Verify ALB listeners redirect HTTP to HTTPS, certificate hostname matches, security groups allow only intended public ports, target groups show healthy targets, and `/ready`, `/healthz`, and `/api/tasks` return expected responses.

```bash
kubectl -n devops-app get ingress,svc,pods
kubectl -n devops-app describe ingress devops-app
kubectl -n devops-app get events --sort-by=.lastTimestamp
curl -fsS https://app.example.com/healthz
curl -fsS https://app.example.com/ready
curl -fsS https://app.example.com/api/tasks
```

The existing smoke script expects base URL and can be run against staging/prod after deployment. Do not expose a debug/admin endpoint publicly.

## 13. Step 10 — monitoring, logs, alerts, operations

The repo includes Prometheus/Grafana for local Compose practice, and the API exports `/metrics`. For EKS production, choose either AWS-native observability (CloudWatch Container Insights/CloudWatch Logs, Amazon Managed Service for Prometheus and Amazon Managed Grafana) or a maintained Prometheus/Grafana stack. Configure retention, access control, encryption, and cost limits. Export structured application logs to stdout/stderr; collect them centrally. Add alarms for 5xx rate, latency, pod restarts, CPU/memory saturation, RDS connections/storage/CPU, ALB target health, and failed backups. Define an on-call owner and runbooks.

Backups: enable automated RDS backups and point-in-time recovery, test restore to a separate instance, and record RPO/RTO. A backup policy without restore tests is unproven. Deployments: retain previous image digests and use `kubectl rollout history`, `kubectl rollout undo`, or redeploy the prior SHA. Database schema changes should follow expand/contract migration patterns so rollback is safe.

## 14. Step 11 — production release and rollback checklist

Before first production traffic:

- CI passes backend typecheck/tests, frontend build, Compose integration/smoke test, dependency/image scan, and manifest validation.
- Images are immutable SHA tags/digests in ECR; scan findings have an explicit policy.
- RDS is private, encrypted, multi-AZ as required, backed up, deletion-protected, and reachable only from app security group.
- No secrets in repository, image, logs, or GitHub plaintext variables; workload secret access is narrowly scoped.
- EKS nodes are private; cluster access uses roles/access entries; add-ons/controllers are supported and patched.
- ALB/ACM/DNS work, health checks are healthy, and TLS redirect is enforced.
- Resource requests/limits, probes, replica count, disruption budget, and AZ spreading are set.
- Alerts, dashboards, audit logs, incident contact, backup restore, and rollback steps are tested.
- Run a staging canary or limited rollout and verify task creation/listing before shifting all production traffic.

Rollback commands:

```bash
kubectl -n devops-app rollout history deployment/backend
kubectl -n devops-app rollout undo deployment/backend
kubectl -n devops-app rollout status deployment/backend
kubectl -n devops-app rollout undo deployment/frontend
```

With GitOps, revert the desired-state commit and let the controller reconcile. Prefer redeploying the prior immutable image digest over rebuilding old source.

## 15. Common failures and where to look

| Symptom | First checks |
|---|---|
| `ImagePullBackOff` | image URI/tag in Deployment; ECR repository/region; node role ECR pull policy; `kubectl describe pod`. |
| CI gets `AccessDenied` assuming role | GitHub OIDC provider; exact `sub` branch/environment condition; workflow has `id-token: write`; role trust audience. |
| CI can assume AWS but `kubectl` forbidden | EKS access entry/access policy or RBAC; role ARN actually used by kubeconfig. |
| Pods cannot reach RDS | private routes/DNS; RDS security group source; worker/pod SG; DB subnet group; secret host/port; TLS settings. |
| ALB absent or targets unhealthy | AWS Load Balancer Controller logs/IAM; Ingress class/annotations; subnet tags; health-check path and service ports. |
| `/api` fails but frontend loads | nginx proxy service DNS; backend Service selector/port; readiness; CORS only if browser calls a different origin directly. |
| `kubectl rollout` stuck | `kubectl describe deployment/pod`, events, logs, readiness probe, resource limits, DB readiness, image pull. |
| HPA has unknown metrics | metrics-server or CloudWatch/Prometheus adapter and resource requests. |

Useful commands:

```bash
kubectl -n devops-app get all
kubectl -n devops-app get events --sort-by=.lastTimestamp
kubectl -n devops-app describe pod POD_NAME
kubectl -n devops-app logs deploy/backend --all-pods=true --tail=200
kubectl -n kube-system logs deploy/aws-load-balancer-controller --tail=200
aws eks describe-cluster --name devops-app-eks --region "$AWS_REGION"
```

## 16. Cleanup for a practice environment

First delete application ingress so ALB is removed, then database (after exporting anything needed), then cluster. Keep or delete ECR images intentionally. RDS deletion protection must be disabled and a final snapshot handled deliberately. Remove NAT gateways and load balancers if the cluster stack does not clean them up. Verify Cost Explorer after cleanup.

```bash
kubectl delete -k k8s/overlays/prod
# Take/verify final RDS snapshot, then delete RDS and subnet group when safe.
eksctl delete cluster -f cluster.yaml
```

Deletion is irreversible for data without a backup. For real production, use reviewed IaC destroy plans and retention policies rather than copying cleanup commands blindly.

## 17. How this relates to the repository files

| Repository path | Role / production adaptation |
|---|---|
| `backend/src/server.ts`, `app.ts`, `db.ts` | API startup, routes, readiness, startup migration; move production migrations to a Job. |
| `frontend/src`, `frontend/nginx.conf` | React SPA and `/api` reverse proxy; validate service DNS and health checks. |
| `backend/Dockerfile`, `frontend/Dockerfile` | Multi-stage images; consider digest pinning and hardened runtime. |
| `docker-compose.yml` | Local integration stack; not a production scheduler/database setup. |
| `k8s/03-backend.yaml`, `04-frontend.yaml` | Base Deployment/Service/HPA; make production overlay with ECR images and stronger policies. |
| `k8s/02-postgres.yaml`, `01-postgres-secret.yaml` | Local Kubernetes learning only; replace with RDS + Secrets Manager integration. |
| `k8s/05-ingress.yaml` | Minikube nginx Ingress; replace with AWS ALB Ingress. |
| `.github/workflows/ci.yml` | Existing CI + GHCR push; change registry to ECR and require scans before deploy. |
| `.github/workflows/deploy-eks.yml` | Existing manual GHCR deployment; replace/manual-gate with OIDC + ECR SHA deployment or choose CodePipeline. |
| `monitoring/` and `docker-compose.monitoring.yml` | Local Prometheus/Grafana exercise; production needs persistent, access-controlled monitoring and alerting. |

## 18. Official references

- [Create an EKS cluster](https://docs.aws.amazon.com/eks/latest/userguide/create-cluster.html)
- [eksctl create/manage clusters](https://docs.aws.amazon.com/eks/latest/eksctl/creating-and-managing-clusters.html)
- [EKS best practices: load balancing](https://docs.aws.amazon.com/eks/latest/best-practices/load-balancing.html)
- [EKS access entries](https://docs.aws.amazon.com/eks/latest/userguide/creating-access-entries.html)
- [CodePipeline deploy to EKS](https://docs.aws.amazon.com/codepipeline/latest/userguide/tutorials-eks-deploy.html)
- [Use Secrets Manager secrets in EKS](https://docs.aws.amazon.com/secretsmanager/latest/userguide/integrate_eks.html)
- [EKS add-ons](https://docs.aws.amazon.com/eks/latest/userguide/workloads-add-ons-available-eks.html)
- [GitHub Actions OIDC in AWS](https://docs.github.com/actions/deployment/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services)
- [ECR user guide](https://docs.aws.amazon.com/AmazonECR/latest/userguide/what-is-ecr.html)

---

**Suggested learning order:** local app -> Compose -> local Kubernetes (kind/minikube) -> ECR image publish -> EKS staging -> RDS/secrets/ALB -> CI/CD -> production controls. Keep the simple local workflow intact while progressively replacing learning-only infrastructure with managed AWS services.
