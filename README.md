# Inventory and Order Management System

A full-stack inventory and order management application built with **React 18 (Vite + TypeScript + Tailwind CSS)**, **FastAPI**, **SQLAlchemy 2.x + Alembic**, **Psycopg 3**, and **PostgreSQL**, designed to prevent overselling under concurrent order confirmations.

## Architecture

- **Frontend (`frontend/`)**: React 18 SPA with Dashboard, Product Catalogue, Stock Receipts, Orders List, Order Builder & Detail, and Stock Movement History.
- **Backend (`backend/`)**: Layered FastAPI application (`routers` -> `services` -> `repositories`), structured JSON logging with `X-Request-ID`, unified error format (`{ code, message, details }`), and Alembic migrations.
- **Database**: PostgreSQL with `products`, `orders`, `order_items`, and `stock_movements` tables, enforced by `CHECK(quantity_on_hand >= 0)`, `CHECK(quantity > 0)`, `UNIQUE(order_id, product_id)`, and locking reads (`SELECT ... FOR UPDATE`) ordered deterministically by `product_id`.

## Deploying on Render (Free Tier, Native Python + Static Site)

### 1. Create Managed PostgreSQL (Free)

- Create a new **PostgreSQL** database on Render (Free plan).
- Copy its **Internal Database URL** (for the backend service in the same region). The backend automatically normalizes Render's `postgres://` or `postgresql://` URL to `postgresql+psycopg://`.

### 2. Deploy Backend Web Service (Python Runtime, No Docker)

- **Service Type:** Web Service
- **Runtime:** Python 3
- **Root Directory:** `backend`
- **Build Command:**
  ```bash
  pip install -r requirements.txt
  ```
- **Start Command:**
  ```bash
  alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT
  ```
- **Health Check Path:** `/api/health`
- **Environment Variables:**
  - `DATABASE_URL` = *(paste Render Internal Database URL)*
  - `PYTHON_VERSION` = `3.12.7`
  - `LOG_LEVEL` = `INFO`
  - `DB_POOL_SIZE` = `5`
  - `DB_MAX_OVERFLOW` = `10`
  - `CORS_ORIGINS` = *(leave empty if using Render Static Site rewrite rules below, or set to your frontend origin)*

### 3. Deploy Frontend Static Site (Free)

- **Service Type:** Static Site
- **Root Directory:** `frontend`
- **Build Command:**
  ```bash
  npm install && npm run build
  ```
- **Publish Directory:** `dist`
- **Redirects / Rewrites (in Render Static Site settings):**
  1. Source: `/api/*` -> Destination: `https://<your-backend-service>.onrender.com/api/*` -> Action: **Rewrite**
  2. Source: `/*` -> Destination: `/index.html` -> Action: **Rewrite**

## Local Development

### Backend

```bash
cd backend
uv sync
cp .env.example .env
# Set DATABASE_URL to your PostgreSQL instance (or sqlite+pysqlite:///./dev_inventory.db)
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

### Seed Sample Data & Replay Oversell Demo

```bash
python3 scripts/seed_sample_data.py --base-url http://127.0.0.1:8000
python3 scripts/demo_oversell.py --base-url http://127.0.0.1:8000
```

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

To run the PostgreSQL row-locking concurrency, deadlock, idempotency, and reconciliation tests against a live PostgreSQL database:

```bash
TEST_DATABASE_URL="postgresql+psycopg://inventory:inventory_pass@127.0.0.1:5432/inventory_test" uv run pytest -v
```

Stock reconciliation check (`SUM(stock_movements.change_qty) == products.quantity_on_hand`):

```bash
cd backend && uv run python -m app.reconcile
```

### Frontend & End-to-End

```bash
cd frontend
npm run lint
npm test
npm run build
```
