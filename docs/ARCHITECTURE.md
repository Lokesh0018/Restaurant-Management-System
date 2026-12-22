# System Architecture

![System architecture](../diagrams/01-system-architecture.png)

## 1. Layers

### Client layer (4 web apps, one codebase)
| App | Route | Key features |
|---|---|---|
| **Customer web app** | `/t/:tableNo?k=<signed key>` | Menu with categories, veg/spice tags and photos · cart · notes ("no onion") · place order (the first order **opens the table**) · **live order and table status** · **order more anytime** · call waiter · **Request bill** · view bill |
| **Kitchen Display (KDS)** | `/kds` | Every order with **food items + table number** · columns Pending · Accepted · Preparing · Prepared · Ready · Pending cards are greyed "waiting for waiter confirm", and **Start appears only after the waiter confirms** · one tap moves a card to the next column · tick individual items · chime and flash on new orders · red cards when over the SLA · works full-screen on any TV or monitor |
| **Waiter app** | `/waiter` | "My tables" with table status (Opened / Active / Bill requested / Paid) · new-table push notification with **Acknowledge** · orders with items + table number · **Confirm order** (→ Accepted, table Active, kitchen unlocked) · "Ready for pickup" alerts · **Mark Served** · **Give bill** · **Record payment** · **Close table** (→ Inactive) · clock in / clock out |
| **Admin dashboard** | `/admin` | Menu and prices · 17 tables and QR code printing · staff, shifts and which waiters cover each section · round-robin "next up" per section · live floor view · reports |

All four are built as **one Next.js (React) PWA** with role-based routes. A single codebase means one deployment, shared UI components and one place for business logic.

### API layer
- **REST API** (Node.js with Express or NestJS): every write goes through here and is validated.
- **Real-time gateway** (Socket.IO). Clients join rooms:

| Room | Who joins | Receives |
|---|---|---|
| `kitchen` | KDS screens | new orders, status changes, waiter names, SLA alerts |
| `waiter:{staffId}` | one waiter's phone | assignments, ready-for-pickup, re-assign notices |
| `table:{tableNo}` | customer phones at that table | status of their orders |
| `admin` | managers | everything, plus escalations |

### Backend services
These start as **modules inside one Node.js app** (a modular monolith). Split them into separate services only if load ever requires it, which is unlikely for one restaurant.

| Module | Responsibility |
|---|---|
| Auth and table session | Verify the signed QR key, staff JWT login with PIN for KDS and waiters. Owns the **table lifecycle**: Inactive → Opened (first order) → Active (waiter confirms) → Bill requested → Paid → Inactive (waiter closes) |
| Menu | Categories, items, add-ons, availability ("86" an item), prep-time per item |
| Order | Create an order, add items, price and tax, order number |
| **Status engine** | Finite-state machine: allowed transitions only, writes the `*_at` timestamps and `order_status_history`, publishes events |
| **Waiter assignment engine** | Picks a waiter when a table is opened: round robin among the section's on-shift waiters (overflow: all on-shift waiters). The waiter stays sticky for the visit. 60 s acknowledge timer, re-assignment |
| Notification | Fans events out to Socket.IO rooms and Web Push / FCM |
| Billing and reports | Bill on request via QR: the waiter gives the bill once every order is served, records the payment (cash / UPI / card), then closes the table. Also daily sales, prep time and waiter performance reports |

### Data layer
| Store | Used for |
|---|---|
| **PostgreSQL** | Source of truth. Schema in [`database/schema.sql`](../database/schema.sql) |
| **Redis** | Pub/Sub for events · Socket.IO adapter · live waiter-load counters · **BullMQ delayed jobs** for SLA timers and the 60 s acknowledge timeout |
| Object storage (S3 / Supabase Storage / Cloudinary) | Menu photos |

## 2. Real-time event flow

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer (Table 7)
    participant API as REST API
    participant SE as Status Engine
    participant WA as Waiter Assignment
    participant R as Redis Pub/Sub
    participant GW as Socket.IO Gateway
    participant K as KDS (kitchen)
    participant W as Waiter W2

    C->>API: POST /orders {items}
    API->>SE: create order → PENDING (table 7 OPENED)
    SE->>R: order.created
    API->>WA: assign(table session)
    WA->>R: waiter.assigned (W2)
    R->>GW: events
    GW-->>K: greyed card "waiting for waiter confirm" (items + Table 7)
    GW-->>W: push "Table 7 opened" → Acknowledge
    GW-->>C: status = Pending
    W->>API: PATCH /orders/:id/status ACCEPTED (confirm at table)
    API->>SE: validate, stamp accepted_at, table 7 → ACTIVE
    SE->>R: order.status_changed
    GW-->>K: card unlocked → Start
    K->>API: PATCH status PREPARING → PREPARED → READY
    GW-->>C: live status updates
    GW-->>W: READY → "Pick up Table 7"
    W->>API: PATCH status SERVED
    GW-->>K: card removed
    GW-->>C: "Served ✓"
    Note over C,W: Order more → repeat from POST /orders (same waiter)
    C->>API: POST /sessions/current/request-bill
    GW-->>W: "Table 7 wants the bill" (table BILL_REQUESTED, ordering locked)
    W->>API: give bill → record payment (table PAID) → close table
    GW-->>C: bill, then "Thank you" (table INACTIVE)
```

**Rule:** clients never change state locally. They call the API, and the UI updates only from the broadcast event. This keeps every screen consistent.

## 3. Recommended tech stack

| Concern | Choice | Why |
|---|---|---|
| Frontend | Next.js + React + Tailwind, PWA | One codebase for 4 apps, installable on phones and the KDS |
| Backend | Node.js + NestJS (or Express) + TypeScript | Same language as the frontend, strong WebSocket support |
| Real-time | Socket.IO + Redis adapter | Rooms, auto-reconnect, works behind proxies |
| Database | PostgreSQL 15+ | Relational data, transactions for order + assignment |
| Jobs / timers | BullMQ (Redis) | Reliable delayed jobs for SLA and acknowledge timeouts |
| Push | Web Push (VAPID) or Firebase Cloud Messaging | Waiter alerts when the phone is locked |
| Payments (optional) | Razorpay / Stripe / UPI QR | Pay at the table |
| Hosting | 1 VPS (2 vCPU / 4 GB) or Railway / Render + managed Postgres | 17 tables is a small load |

**Low-code alternative:** Supabase (Postgres + Realtime + Auth + Edge Functions) can replace the custom Node API, Redis and Socket.IO. The status engine and assignment logic then live in Postgres functions and triggers or Edge Functions, and the clients subscribe to Supabase Realtime channels.

## 4. Security
- **QR codes contain a signed key**: `/t/7?k=HMAC(secret, "table:7")`. Customers cannot order for another table by editing the URL. Regenerate the keys if they leak.
- The first order opens the table, but **nothing reaches the kitchen until the assigned waiter confirms it at the table**. This also stops fake orders from someone who scans the QR code off-site. Orders are refused while the table is BILL_REQUESTED or PAID.
- Rate limit order creation per table session (e.g. 10 per minute) to stop spam.
- Staff use JWT login. KDS and waiter devices use a short PIN and **role-based access**: only the assigned waiter (or a manager) can confirm orders, give the bill, record payment and close the table. A waiter cannot set PREPARING, and a chef cannot set ACCEPTED or SERVED.
- All status changes are written to `order_status_history` with the user who made them (audit trail).
- HTTPS everywhere. Secure WebSockets (WSS).

## 5. Reliability
- KDS and waiter apps **auto-reconnect** and re-fetch `GET /orders?active=true` after a reconnect, so no order is ever missed.
- Status updates are **idempotent**: `PATCH` with `expected_status` is rejected if another device already moved the order.
- Keep a local **printer fallback**: optionally print a kitchen ticket if the KDS is offline for more than 30 s.
- Daily Postgres backups.

## 6. Hardware checklist (17 tables)
| Item | Qty |
|---|---|
| Printed QR stands or stickers (table number + QR code) | 17 (+ spares) |
| Kitchen monitor/TV 32"+ with mini-PC, Android TV stick or Raspberry Pi 5 | 1 (2 if separate hot/cold stations) |
| Optional touch overlay or USB bump bar | 1 |
| Waiter phones (their own phones are fine) | 1 per waiter |
| Manager laptop or tablet | 1 |
| Reliable Wi-Fi covering the dining area and kitchen | 1 |
