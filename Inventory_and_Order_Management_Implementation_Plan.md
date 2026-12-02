# Inventory and Order Management System: Implementation Plan

**Student:** Ashutosh Rathod · **Date:** 2 December 2026

## Goals and scope

The system must make it impossible to confirm an order for stock that is not there, while giving staff one clean place to manage products, receipts and orders. Everything below keeps your original design: React, FastAPI, MySQL (InnoDB), Docker, ECS Fargate and RDS, with transactional order confirmation as the core feature.

**In scope (as in your project description)**

- Product catalogue with unique SKU, name and quantity on hand
- Stock receipts that increase quantity and are logged as stock movements
- Customer orders with line items, created as drafts and then confirmed
- Atomic confirmation: status change, stock deduction and movement entries commit together or not at all
- Stock movement history that traces any quantity change to its receipt or order
- Containerised deployment behind a load balancer

**Small additions I made (they support the idea without changing it)**

- Order statuses: `draft`, `confirmed`, `cancelled`, so a draft can be abandoned cleanly
- A `version` counter and `updated_at` on products and orders, for debugging and optional optimistic checks
- A dashboard with low-stock and recent-activity widgets, built only from existing tables
- Pagination, search and filters on list endpoints, a health check, structured logs and request IDs
- Simple API-key or JWT login with two roles (`admin`, `staff`). This is optional and can be dropped if the internship brief did not need it

**Out of scope:** payments, shipping, multi-warehouse stock, returns, and reservation of stock at draft time. Stock is only deducted on confirmation, exactly as described in your project.

## Architecture overview

Three tiers, exactly as in your design: a React interface, a FastAPI backend that owns every stock rule, and MySQL as the single source of truth.

```mermaid
flowchart LR
    B[Browser] --> ALB[Load Balancer<br/>HTTPS, routing]
    subgraph ECS[ECS on Fargate]
        FE[Frontend<br/>Nginx and React build]
        BE[Backend API<br/>FastAPI on Uvicorn]
    end
    ALB -- "/*" --> FE
    ALB -- "/api/*" --> BE
    BE -- SQL --> DB[(RDS MySQL<br/>InnoDB, private)]
```

The load balancer sends `/api/*` to the backend and everything else to the frontend. Only the backend can reach the database, so all stock changes pass through the transaction logic. Images are pulled from Amazon ECR; database credentials come from Secrets Manager.

## Database design

Four tables on MySQL 8 with InnoDB, as in your design. Integrity rules live in the database as well as the API, so a bug in one layer cannot corrupt stock.

| Table | Key columns | Constraints and indexes |
| --- | --- | --- |
| products | id, sku, name, quantity_on_hand, reorder_level, version, created_at, updated_at | UNIQUE(sku); CHECK(quantity_on_hand >= 0); index on name |
| orders | id, customer_ref, status, created_at, confirmed_at, updated_at | status in (draft, confirmed, cancelled); index on (status, created_at) |
| order_items | id, order_id, product_id, quantity | FK to orders (cascade delete) and products; CHECK(quantity > 0); UNIQUE(order_id, product_id) |
| stock_movements | id, product_id, change_qty, reason, order_id (nullable), note, created_at | FK to products and orders; index on (product_id, created_at); reason in (receipt, order_deduction, adjustment) |

**Why these choices**

- `CHECK(quantity_on_hand >= 0)` is the last line of defence: even a faulty query cannot push stock below zero (MySQL 8.0.16 or later enforces CHECK).
- `UNIQUE(order_id, product_id)` stops duplicate lines for one product; the API merges quantities instead.
- `change_qty` is signed: receipts are positive, deductions negative. The sum of movements for a product must equal its `quantity_on_hand`, which gives a simple reconciliation query and test.
- `order_id` on a movement is filled only for deductions, matching your description.
- Schema changes are managed with Alembic migrations, and SQLAlchemy 2.x maps the tables.

```sql
CREATE TABLE products (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  sku VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  quantity_on_hand INT NOT NULL DEFAULT 0,
  reorder_level INT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_qty CHECK (quantity_on_hand >= 0)
) ENGINE=InnoDB;
```

## Backend design

FastAPI with a layered structure: routers handle HTTP, services hold business rules and own the transactions, repositories hold SQL. This keeps the order logic testable without a web server.

```text
backend/
  app/
    main.py            # app factory, middleware, router mounting
    config.py          # settings from environment variables
    db.py              # SQLAlchemy engine, session, transaction helper
    models.py          # ORM models
    schemas.py         # Pydantic request/response models
    routers/           # products.py, stock.py, orders.py, movements.py, dashboard.py
    services/          # product_service.py, stock_service.py, order_service.py
    errors.py          # domain errors mapped to HTTP responses
  alembic/             # migrations
  tests/
```

**REST endpoints**

| Method and path | Purpose | Notable responses |
| --- | --- | --- |
| GET /api/products | List with search, pagination, low-stock filter | 200 |
| POST /api/products | Register a product | 201; 409 if SKU exists |
| PATCH /api/products/{id} | Edit name or reorder level (never quantity) | 200; 404 |
| POST /api/stock/receipts | Record incoming stock; writes a movement | 201; 422 if quantity is not positive |
| GET /api/products/{id}/movements | Movement history for one product | 200 |
| GET /api/movements | Global history with filters by product, reason, date | 200 |
| POST /api/orders | Create a draft order with lines | 201; 422 on bad input |
| GET /api/orders and /api/orders/{id} | List and detail, including stock check per line | 200; 404 |
| PUT /api/orders/{id}/items | Replace lines of a draft order | 200; 409 if not draft |
| POST /api/orders/{id}/confirm | Atomic confirmation (next section) | 200; 409 with shortage details |
| POST /api/orders/{id}/cancel | Cancel a draft order | 200; 409 if already confirmed |
| GET /api/dashboard | Totals, low-stock items, recent movements | 200 |
| GET /api/health | Liveness and database check for the load balancer | 200 |

**Quality rules for a strong backend**

- Pydantic validates every input: positive integers, SKU pattern, maximum lengths, maximum lines per order.
- One error format everywhere: `{ "code": "INSUFFICIENT_STOCK", "message": "...", "details": [...] }`, so the UI can show exact shortages.
- Quantity on hand is never editable through a generic update. It changes only through receipts and confirmations, so every change has a movement row.
- Connection pool sized for the container count, with `pool_pre_ping` enabled; credentials come from AWS Secrets Manager in production.
- Request-ID middleware and JSON logs, so a failed confirmation can be traced in CloudWatch.
- CORS is closed by default; with the load balancer routing both `/api/*` and the UI under one domain, no cross-origin access is needed.

## Order confirmation: concurrency and idempotency

Confirmation runs as one MySQL transaction that locks first and checks second, so two simultaneous requests cannot both claim the same units. This is the heart of the project and gets the most testing.

1. Open a transaction (`REPEATABLE READ`, the InnoDB default, is sufficient because every read that matters is a locking read).
2. `SELECT ... FROM orders WHERE id = ? FOR UPDATE`. If the status is already `confirmed`, commit and return success with no deduction (idempotent). If `cancelled`, return a conflict.
3. Load the order lines, sort them by `product_id`, and run `SELECT ... FROM products WHERE id IN (...) ORDER BY id FOR UPDATE`. A fixed lock order prevents deadlocks between orders that share products.
4. Compare each requested quantity with `quantity_on_hand`. If any line is short, roll back and return `409 INSUFFICIENT_STOCK` listing every short product with requested and available amounts.
5. Otherwise deduct each product, insert one negative `stock_movements` row per line with the `order_id`, set the order to `confirmed` with `confirmed_at`, and commit.
6. On a deadlock or lock-wait timeout (MySQL errors 1213 and 1205), retry the whole transaction up to three times with a short random delay, then return `503`.

**Worked example from your project:** a product has 10 units and two draft orders each want 7. The first confirmation locks the product row, sees 10, deducts 7 and commits. The second waits on the lock, then sees 3, rolls back and receives a 409 saying 7 requested and 3 available.

**Extra safeguards**

- The `CHECK(quantity_on_hand >= 0)` constraint rejects any deduction that would go negative, even if the application check were skipped.
- Receipts use the same pattern: lock the product row, add the quantity, insert the movement, commit.
- An optional `Idempotency-Key` header on order creation avoids duplicate drafts when a user double-clicks or the network retries.
- A nightly reconciliation query compares each product's quantity with the sum of its movements and logs any mismatch.

## UI/UX design

The interface should feel like a fast, calm operations tool: clear tables, obvious status colours, and error messages that tell staff exactly what to fix. It keeps the three screens from your project (catalogue, stock receipts, orders) and adds a dashboard as the landing page.

**Stack:** React 18 with Vite and TypeScript, React Router, TanStack Query for server data and caching, React Hook Form with Zod for validation, and Tailwind CSS with a small component set (shadcn/ui or Radix primitives) for consistent, accessible controls.

| Screen | What the user does | Key design details |
| --- | --- | --- |
| Dashboard | Sees stock health at a glance | Cards for total products, units on hand, low-stock count, orders waiting for confirmation; recent movements list |
| Product catalogue | Searches, adds and edits products | Sortable table, SKU search, low-stock badge, slide-over form to add a product, row click opens the product's movement history |
| Stock receipts | Records incoming goods | Product picker with search, quantity field, note; after saving, the new quantity is shown and highlighted |
| Orders list | Tracks orders by status | Tabs for Draft, Confirmed, Cancelled; coloured status chips; search by customer reference |
| Order builder and detail | Creates and confirms an order | Add lines with live "available now" per product, red warning when requested exceeds available, a single Confirm button with a confirmation dialog |
| Movement history | Audits any change | Filters by product, reason and date; each deduction links to its order, each receipt shows its note |

**Behaviours that make it feel strong**

- On a `409 INSUFFICIENT_STOCK` response, the order screen highlights the short lines and shows requested versus available numbers, rather than a generic error.
- The Confirm button disables while the request is in flight, and the UI treats a repeated confirm as success because the API is idempotent.
- After any receipt or confirmation, product and dashboard queries refresh so numbers never look stale.
- Loading skeletons, empty states with a clear next action, and toast messages for success and failure.
- Responsive layout (sidebar collapses to a top menu on tablets), keyboard-friendly forms, visible focus states and sufficient colour contrast.
- Consistent visual language: one accent colour, green for healthy stock and confirmed, amber for low stock and draft, red for shortages and cancelled.

## Testing strategy

The oversell scenario from your project becomes an automated test that runs against a real MySQL container, because mocks cannot reproduce row locking.

| Level | Tool | What it proves |
| --- | --- | --- |
| Unit | pytest | Validation rules, shortage calculation, error mapping |
| API integration | pytest with httpx and a MySQL test container | Each endpoint's success and failure paths, SKU conflicts, draft-only edits |
| Concurrency | pytest with threads or asyncio, 20 parallel requests | Stock never goes negative; successful confirmations never exceed available units |
| Idempotency | pytest | Confirming the same order twice deducts only once |
| Reconciliation | SQL assertion after every test run | Sum of movements equals quantity on hand for every product |
| Frontend | Vitest and React Testing Library | Forms, shortage display, disabled states |
| End to end | Playwright | Add product, receive stock, create order, confirm, see updated history |

**Key concurrency test:** seed a product with 10 units, create 5 draft orders of 7 units each, confirm all five at once. Exactly one must succeed, four must return 409, the final quantity must be 3, and there must be exactly one deduction movement.

**Second test:** create orders that share products in opposite line order, confirm them in parallel, and assert there are no unhandled deadlocks.

GitHub Actions runs linting (ruff, ESLint), the tests above and the Docker builds on every push.

## Docker and AWS deployment

Deployment follows your design: two containers on ECS Fargate behind an Application Load Balancer, with MySQL on RDS so replacing a container never touches data.

**Containers**

- Frontend: multi-stage build (Node builds the React app, Nginx serves the static files), with an SPA fallback to `index.html`.
- Backend: slim Python image, non-root user, Uvicorn serving FastAPI, a `HEALTHCHECK` on `/api/health`.
- Local development: `docker-compose.yml` with the two services plus a MySQL container, so the whole stack starts with one command.

**AWS resources**

| Component | Setup |
| --- | --- |
| Images | Two Amazon ECR repositories, images tagged with the git commit |
| Compute | One ECS cluster, two Fargate services (frontend, backend), at least 2 tasks each for availability |
| Routing | ALB listener rules: `/api/*` to the backend target group, everything else to the frontend target group; HTTPS with an ACM certificate |
| Database | RDS for MySQL in private subnets, automated backups enabled, security group allowing only the backend tasks |
| Secrets | Database credentials in AWS Secrets Manager, injected into the task definition |
| Logs and alarms | CloudWatch logs for both services; alarms on 5xx rate, unhealthy targets and RDS CPU |

**Release flow:** a push to the main branch builds both images, pushes them to ECR, runs the Alembic migration as a one-off ECS task, then updates the services with a rolling deployment. Migrations are written to be backward compatible so old and new containers can run side by side for a few minutes.

Infrastructure is described in Terraform or AWS CDK so it can be rebuilt and reviewed, rather than clicked together in the console.

## Timeline, risks and definition of done

Nine weeks fit your internship window (4 May to 3 July 2026), with the order logic built and proven before interface and deployment work begin.

| Phase | Weeks | Work |
| --- | --- | --- |
| Foundation | 1 to 2 | Schema, migrations, product API, stock receipts, Docker Compose |
| Orders | 3 to 4 | Draft orders, atomic confirm, movement history, error format |
| **Gate** | end of week 4 | Oversell test passes |
| Interface | 5 to 6 | Catalogue screen, receipt form, order builder, dashboard |
| Hardening | 7 | Concurrency tests, reconciliation, Playwright flows, bug fixes |
| **Gate** | end of week 7 | All tests green in CI |
| Deployment | 8 to 9 | ECR and ECS setup, RDS and secrets, CI/CD pipeline, docs and demo |

The order engine comes first because everything else depends on it. The oversell test is the gate before any interface polish.

**Risks and fallbacks**

| Risk | Mitigation |
| --- | --- |
| Deadlocks under parallel confirmations | Fixed lock order, bounded retries, and a parallel test with opposite line orders |
| Screens showing stale quantities | Refetch after every write; the server is the judge, so a stale screen can only cause a clean 409 |
| Scope creep into login and reports | Keep them marked optional; the core flow ships first |
| AWS setup taking longer than planned | Prove everything in Docker Compose first; define infrastructure as code; use small Fargate sizes |
| Late schema changes | Alembic migrations written to be backward compatible |

**Definition of done**

- [ ] The concurrency test (10 units, five orders of 7) passes on every CI run
- [ ] Movement totals match quantity on hand for every product after the full test suite
- [ ] All six screens work on laptop and tablet widths, with clear shortage messages
- [ ] The app runs on ECS behind HTTPS, and replacing a container keeps all data
- [ ] A README covers setup, API list and deployment steps, plus a short demo that replays the 10-unit, two-orders-of-7 example
