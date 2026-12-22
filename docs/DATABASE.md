# Database Design (PostgreSQL)

The full runnable schema is in [`../database/schema.sql`](../database/schema.sql). It creates every table below, a trigger that **enforces the status order and stamps the times automatically**, and seeds 17 tables in 3 sections.

```mermaid
erDiagram
    SECTIONS ||--o{ RESTAURANT_TABLES : contains
    SECTIONS ||--o{ SECTION_OWNERS : "owned by"
    STAFF ||--o{ SECTION_OWNERS : owns
    STAFF ||--o{ SHIFTS : works
    RESTAURANT_TABLES ||--o{ TABLE_SESSIONS : "visits"
    STAFF ||--o{ TABLE_SESSIONS : "sticky waiter"
    TABLE_SESSIONS ||--o{ ORDERS : has
    TABLE_SESSIONS ||--o| BILLS : "billed as"
    ORDERS ||--|{ ORDER_ITEMS : contains
    MENU_CATEGORIES ||--o{ MENU_ITEMS : groups
    MENU_ITEMS ||--o{ ORDER_ITEMS : "ordered as"
    ORDERS ||--o{ ORDER_STATUS_HISTORY : "audit"
    ORDERS ||--o{ WAITER_ASSIGNMENTS : "assigned via"
    STAFF ||--o{ WAITER_ASSIGNMENTS : receives

    RESTAURANT_TABLES {
        int table_no "1..17"
        int section_id
        text qr_secret
    }
    TABLE_SESSIONS {
        uuid id
        int table_id
        int waiter_id
        enum status "OPENED|ACTIVE|BILL_REQUESTED|PAID|CLOSED"
        timestamptz opened_at
        timestamptz activated_at
        timestamptz bill_requested_at
        timestamptz paid_at
        timestamptz closed_at
    }
    BILLS {
        uuid id
        uuid table_session_id
        numeric total
        enum status "ISSUED|PAID"
        text payment_method
    }
    ORDERS {
        uuid id
        int order_no
        enum status
        int waiter_id
        timestamptz created_at
        timestamptz accepted_at
        timestamptz preparing_at
        timestamptz prepared_at
        timestamptz ready_at
        timestamptz served_at
    }
    ORDER_ITEMS {
        bigint id
        uuid order_id
        int qty
        text note
        bool is_done
    }
    WAITER_ASSIGNMENTS {
        bigint id
        uuid order_id
        int waiter_id
        enum reason
        timestamptz acknowledged_at
        timestamptz timed_out_at
    }
    STAFF {
        int id
        text name
        enum role
    }
```

## Tables

| Table | Purpose |
|---|---|
| `settings` | Single row: expo on/off, SLA minutes, ack timeout, tax (the `weight_*` columns are no longer used: assignment is round robin) |
| `staff` | Everyone who logs in: admin, manager, chef, expo, waiter, cashier |
| `shifts` | Clock-in/out. Only waiters with an open shift that aren't on break can be auto-assigned |
| `sections` / `section_owners` | Floor sections (A, B, C) and which waiter owns each |
| `restaurant_tables` | The 17 tables, their section, and the secret used to sign the QR key |
| `table_sessions` | One group's visit to a table. Holds the **sticky waiter** and `status` (`OPENED` → `ACTIVE` → `BILL_REQUESTED` → `PAID` → `CLOSED`). A table with no open session is **INACTIVE**. Only one open session per table |
| `menu_categories` / `menu_items` | Menu, prices, prep time, station, availability |
| `orders` | One order (a table can have several per visit). Holds `status` and the 6 automatic timestamps |
| `order_items` | Line items, with a snapshot of name and price, a note, a station and an `is_done` tick |
| `order_status_history` | Every status change: from, to, who, when (audit trail and analytics) |
| `waiter_assignments` | Every assignment and re-assignment, with reason, score, acknowledge and timeout times |
| `waiter_load` (view) | Live load per on-shift waiter (active orders, ready-not-served, open tables, last assigned) |
| `bills` | One bill per table session, created when the waiter gives the bill (`status` `ISSUED` → `PAID`, with payment method and reference) |

## Upgrades (database/upgrades.sql)

Run by the server on every start, so existing databases get new columns without losing data. Every statement is safe to run again.

| Change | What for |
|---|---|
| `settings`: `address`, `phone`, `gstin`, `fssai`, `upi_id`, `upi_name`, `timezone` | Bill details, UPI payee, local time for offers and reports |
| `menu_items`: `options jsonb`, `stock_left int` | Choice groups per dish; portions left (NULL = no limit) |
| `order_items`: `options jsonb` | The choices the guest picked (price already in `unit_price`) |
| `offers` (new table) | Percent / flat offers with category, minimum bill, days and time window |
| `bills`: `discount`, `offer_text` | The offer applied to the bill |
| `table_sessions`: `upi_claimed_at` | When the guest said they paid by UPI |
| `feedback` (new table) | One 1–5 star rating and comment per visit |

## Automatic behaviour inside the database
- `trg_order_status` rejects invalid moves (for example PENDING → READY) and sets `accepted_at`, `preparing_at` and the other `*_at` columns automatically. It also writes `order_status_history`.
- `trg_order_created` logs the initial **PENDING** row.
- `trg_item_done_after` moves the order **PREPARING → PREPARED** as soon as every non-rejected item is ticked.
- Partial unique indexes guarantee **one open session per table** and **one open shift per staff member**.

## Useful queries

```sql
-- Next waiter in turn for a section (same round robin as the app's assignment engine)
SELECT wl.*
FROM waiter_load wl
JOIN section_owners so ON so.staff_id = wl.waiter_id AND so.section_id = $1
ORDER BY last_assigned_at NULLS FIRST, wl.waiter_id
LIMIT 1;

-- Average prep time per item today
SELECT oi.name_snapshot, AVG(o.prepared_at - o.preparing_at) AS avg_prep
FROM orders o JOIN order_items oi ON oi.order_id = o.id
WHERE o.created_at::date = current_date AND o.prepared_at IS NOT NULL
GROUP BY 1 ORDER BY 2 DESC;

-- Waiter performance: average READY → SERVED time
SELECT s.name, COUNT(*) AS served, AVG(o.served_at - o.ready_at) AS avg_pickup
FROM orders o JOIN staff s ON s.id = o.waiter_id
WHERE o.status = 'SERVED' AND o.created_at::date = current_date
GROUP BY s.name ORDER BY avg_pickup;
```
