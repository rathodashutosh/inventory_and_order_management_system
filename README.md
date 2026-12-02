# Inventory and Order Management System

A full-stack inventory and order management application built with **React 18 (Vite + TypeScript + Tailwind CSS)**, **FastAPI**, **SQLAlchemy 2.x + Alembic**, and **MySQL 8 (InnoDB)**, designed to prevent overselling under concurrent order confirmations.

## Architecture

- **Frontend (`frontend/`)**: React 18 SPA served by Nginx. Screens: Dashboard, Product Catalogue, Stock Receipts, Orders List, Order Builder & Detail, and Stock Movement History.
- **Backend (`backend/`)**: Layered FastAPI application (`routers` -> `services` -> `repositories`), structured JSON logging with `X-Request-ID`, unified error format (`{ code, message, details }`), and Alembic migrations.
- **Database**: MySQL 8 (InnoDB) with `products`, `orders`, `order_items`, and `stock_movements` tables, enforced by `CHECK(quantity_on_hand >= 0)`, `UNIQUE(order_id, product_id)`, and locking reads (`SELECT ... FOR UPDATE`) ordered deterministically by `product_id`.
- **Infrastructure (`infra/terraform/` & `.github/workflows/`)**: Docker Compose for local development, Terraform IaC for AWS ECS Fargate + ALB + RDS MySQL + Secrets Manager + CloudWatch alarms, and GitHub Actions CI/CD.

## Quickstart (Docker Compose)

```bash
docker compose up -d --build
```

- Web UI: `http://localhost:8080`
- Backend API & OpenAPI docs: `http://localhost:8000/api/docs`
- Health check: `http://localhost:8080/api/health`

To replay the worked oversell scenario (10 units on hand, two concurrent orders of 7 units):

```bash
python3 scripts/demo_oversell.py --base-url http://localhost:8080
```

## Local Development (Without Docker)

### Backend

```bash
cd backend
uv sync
cp .env.example .env
# Ensure DATABASE_URL points to your MySQL 8 instance
uv run alembic upgrade head
uv run uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Vite proxies `/api/*` requests to `http://localhost:8000`.

## API Endpoints

| Method & Path | Description |
| --- | --- |
| `GET /api/health` | Liveness & database connectivity check |
| `GET /api/dashboard` | KPIs, low-stock items, recent movements |
| `GET /api/products` | Searchable, sortable, paginated product catalogue |
| `POST /api/products` | Register a product (409 on duplicate SKU) |
| `GET /api/products/{id}` | Fetch product details |
| `PATCH /api/products/{id}` | Update name or reorder level (never quantity) |
| `GET /api/products/{id}/movements` | Product-scoped movement history |
| `POST /api/stock/receipts` | Record incoming stock & append `receipt` movement |
| `GET /api/movements` | Global movement history filtered by product, reason, date |
| `GET /api/orders` | List orders filtered by status or customer ref |
| `POST /api/orders` | Create draft order (supports `Idempotency-Key` header) |
| `GET /api/orders/{id}` | Order detail with live `available_quantity` and `shortage` |
| `PUT /api/orders/{id}/items` | Replace line items on a draft order |
| `POST /api/orders/{id}/confirm` | Atomic confirmation with row locks (`409 INSUFFICIENT_STOCK` on shortage) |
| `POST /api/orders/{id}/cancel` | Cancel a draft order |

## Running Tests & Quality Checks

### Backend

```bash
cd backend
uv run ruff check app tests
uv run pytest -v
```

To run the MySQL row-locking concurrency, deadlock, idempotency, and reconciliation tests against a live MySQL 8 database:

```bash
TEST_DATABASE_URL="mysql+pymysql://inventory:inventory_pass@127.0.0.1:3306/inventory_test" uv run pytest -v
```

Nightly or on-demand stock reconciliation check (`SUM(stock_movements.change_qty) == products.quantity_on_hand`):

```bash
cd backend && uv run python -m app.reconcile
```

### Frontend & End-to-End

```bash
cd frontend
npm run lint
npm test
npm run build

# Playwright E2E (with full stack running on :8080 or :5173)
npx playwright test
```

## AWS Deployment (Terraform + GitHub Actions)

1. Provision infrastructure with Terraform:

   ```bash
   cd infra/terraform
   terraform init
   terraform apply -var="acm_certificate_arn=<your-acm-cert-arn>"
   ```

2. Configure repository variables (`AWS_ROLE_ARN`, `ECS_NETWORK_CONFIG`) in GitHub Actions.
3. Pushes to `main` via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) build and push both images to Amazon ECR, run `alembic upgrade head` as a one-off ECS Fargate task, and perform a rolling update on both ECS services.
