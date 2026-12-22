-- Restaurant Management System — PostgreSQL schema (PostgreSQL 13+, also runs on embedded PGlite)
-- 17 tables · QR ordering · waiter confirms orders · KDS statuses · auto waiter assignment · bill via QR
-- The server runs this file once on an empty database (see server/src/db.js).

-- ---------- enums ----------
CREATE TYPE order_status AS ENUM
  ('PENDING','ACCEPTED','PREPARING','PREPARED','READY','SERVED','REJECTED','CANCELLED');
-- table "INACTIVE" = no open session for that table
CREATE TYPE session_status AS ENUM ('OPENED','ACTIVE','BILL_REQUESTED','PAID','CLOSED');
CREATE TYPE bill_status AS ENUM ('ISSUED','PAID');
CREATE TYPE staff_role AS ENUM ('ADMIN','MANAGER','CHEF','EXPO','WAITER','CASHIER');
CREATE TYPE assignment_reason AS ENUM ('auto','manual','reassign_timeout','reassign_clockout','clock_in');

-- ---------- settings (single row) ----------
CREATE TABLE settings (
  id                      int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  restaurant_name         text NOT NULL DEFAULT 'My Restaurant',
  expo_enabled            boolean NOT NULL DEFAULT true,   -- false: PREPARED moves straight to READY
  sla_pending_min         int NOT NULL DEFAULT 2,          -- waiter hasn't confirmed
  sla_preparing_min       int NOT NULL DEFAULT 20,
  sla_ready_min           int NOT NULL DEFAULT 3,
  ack_timeout_sec         int NOT NULL DEFAULT 60,
  weight_active_orders    int NOT NULL DEFAULT 3,
  weight_ready_not_served int NOT NULL DEFAULT 2,
  weight_open_tables      int NOT NULL DEFAULT 1,
  tax_percent             numeric(5,2) NOT NULL DEFAULT 5.00,
  currency                text NOT NULL DEFAULT '₹'
);
INSERT INTO settings DEFAULT VALUES;

-- ---------- staff & shifts ----------
CREATE TABLE staff (
  id          serial PRIMARY KEY,
  name        text NOT NULL,
  role        staff_role NOT NULL,
  phone       text,
  pin_hash    text NOT NULL,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shifts (
  id            serial PRIMARY KEY,
  staff_id      int NOT NULL REFERENCES staff(id),
  clock_in_at   timestamptz NOT NULL DEFAULT now(),
  clock_out_at  timestamptz,
  on_break      boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX one_open_shift_per_staff ON shifts(staff_id) WHERE clock_out_at IS NULL;

-- ---------- floor ----------
CREATE TABLE sections (
  id     serial PRIMARY KEY,
  name   text NOT NULL UNIQUE,     -- 'A', 'B', 'C'
  color  text
);

CREATE TABLE section_owners (
  section_id  int NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  staff_id    int NOT NULL REFERENCES staff(id),
  PRIMARY KEY (section_id, staff_id)
);

CREATE TABLE restaurant_tables (
  id          serial PRIMARY KEY,
  table_no    int NOT NULL UNIQUE CHECK (table_no BETWEEN 1 AND 999),
  section_id  int REFERENCES sections(id),
  seats       int NOT NULL DEFAULT 4,
  is_active   boolean NOT NULL DEFAULT true
);

-- one session = one group's visit: opened by the first QR order, closed by the waiter after payment
CREATE TABLE table_sessions (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id           int NOT NULL REFERENCES restaurant_tables(id),
  status             session_status NOT NULL DEFAULT 'OPENED',
  waiter_id          int REFERENCES staff(id),          -- sticky waiter for the whole visit
  opened_at          timestamptz NOT NULL DEFAULT now(),
  activated_at       timestamptz,                        -- waiter confirmed first order
  bill_requested_at  timestamptz,
  paid_at            timestamptz,
  closed_at          timestamptz,
  closed_by          int REFERENCES staff(id)
);
CREATE UNIQUE INDEX one_open_session_per_table ON table_sessions(table_id) WHERE closed_at IS NULL;

-- ---------- menu ----------
CREATE TABLE menu_categories (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  sort_order int NOT NULL DEFAULT 0
);

CREATE TABLE menu_items (
  id            serial PRIMARY KEY,
  category_id   int NOT NULL REFERENCES menu_categories(id),
  name          text NOT NULL,
  description   text,
  price         numeric(10,2) NOT NULL CHECK (price >= 0),
  is_veg        boolean NOT NULL DEFAULT true,
  prep_minutes  int NOT NULL DEFAULT 15,
  station       text NOT NULL DEFAULT 'kitchen',
  image_url     text,
  is_available  boolean NOT NULL DEFAULT true,
  is_archived   boolean NOT NULL DEFAULT false   -- removed from the menu; kept for old orders
);

-- Dish photos, stored in the database itself (no separate file storage to back up).
-- One photo per menu item; updated_at doubles as the cache-busting version in image URLs.
CREATE TABLE menu_images (
  menu_item_id  int PRIMARY KEY REFERENCES menu_items(id) ON DELETE CASCADE,
  mime          text NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data          bytea NOT NULL,
  credit        text,          -- photographer + licence for openly licensed photos, e.g. "Jamie (CC BY 2.0)"
  source_url    text,          -- where the photo came from (licence page / original)
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- orders ----------
CREATE SEQUENCE order_no_seq START 1001;

CREATE TABLE orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_no         int NOT NULL DEFAULT nextval('order_no_seq') UNIQUE,
  table_session_id uuid NOT NULL REFERENCES table_sessions(id),
  table_id         int NOT NULL REFERENCES restaurant_tables(id),
  status           order_status NOT NULL DEFAULT 'PENDING',
  customer_note    text,
  subtotal         numeric(10,2) NOT NULL DEFAULT 0,
  confirmed_by     int REFERENCES staff(id),           -- waiter who confirmed (PENDING -> ACCEPTED)
  status_reason    text,
  sla_alerted      text[] NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  accepted_at      timestamptz,
  preparing_at     timestamptz,
  prepared_at      timestamptz,
  ready_at         timestamptz,
  served_at        timestamptz,
  closed_at        timestamptz
);
CREATE INDEX orders_active_idx ON orders(status) WHERE status NOT IN ('SERVED','REJECTED','CANCELLED');
CREATE INDEX orders_session_idx ON orders(table_session_id);

CREATE TABLE order_items (
  id            bigserial PRIMARY KEY,
  order_id      uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id  int NOT NULL REFERENCES menu_items(id),
  name_snapshot text NOT NULL,
  unit_price    numeric(10,2) NOT NULL,
  qty           int NOT NULL CHECK (qty > 0 AND qty <= 50),
  note          text,
  station       text NOT NULL DEFAULT 'kitchen',
  is_done       boolean NOT NULL DEFAULT false,
  done_at       timestamptz
);

-- ---------- status audit ----------
CREATE TABLE order_status_history (
  id          bigserial PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status order_status,
  to_status   order_status NOT NULL,
  changed_by  int REFERENCES staff(id),       -- NULL = system / customer
  changed_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- waiter assignment (one per table visit, re-assignments add rows) ----------
CREATE TABLE waiter_assignments (
  id               bigserial PRIMARY KEY,
  table_session_id uuid NOT NULL REFERENCES table_sessions(id) ON DELETE CASCADE,
  waiter_id        int NOT NULL REFERENCES staff(id),
  reason           assignment_reason NOT NULL,
  score            numeric,
  assigned_at      timestamptz NOT NULL DEFAULT now(),
  acknowledged_at  timestamptz,
  timed_out_at     timestamptz,
  assigned_by      int REFERENCES staff(id)
);

-- live load per on-shift waiter (used by the assignment engine)
CREATE VIEW waiter_load AS
SELECT s.id AS waiter_id,
       s.name,
       (SELECT COUNT(*) FROM orders o JOIN table_sessions ts ON ts.id = o.table_session_id
         WHERE ts.waiter_id = s.id AND o.status IN ('PENDING','ACCEPTED','PREPARING','PREPARED'))::int AS active_orders,
       (SELECT COUNT(*) FROM orders o JOIN table_sessions ts ON ts.id = o.table_session_id
         WHERE ts.waiter_id = s.id AND o.status = 'READY')::int AS ready_not_served,
       (SELECT COUNT(*) FROM table_sessions ts WHERE ts.waiter_id = s.id AND ts.closed_at IS NULL)::int AS open_tables,
       (SELECT MAX(assigned_at) FROM waiter_assignments wa WHERE wa.waiter_id = s.id) AS last_assigned_at
FROM staff s
JOIN shifts sh ON sh.staff_id = s.id AND sh.clock_out_at IS NULL AND NOT sh.on_break
WHERE s.role = 'WAITER' AND s.is_active;

-- ---------- billing ----------
CREATE TABLE bills (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_no          serial UNIQUE,
  table_session_id uuid NOT NULL UNIQUE REFERENCES table_sessions(id),
  status           bill_status NOT NULL DEFAULT 'ISSUED',
  subtotal         numeric(10,2) NOT NULL,
  tax              numeric(10,2) NOT NULL,
  total            numeric(10,2) NOT NULL,
  issued_by        int REFERENCES staff(id),
  issued_at        timestamptz NOT NULL DEFAULT now(),
  payment_method   text,                       -- cash / upi / card
  payment_ref      text,
  paid_at          timestamptz,
  paid_recorded_by int REFERENCES staff(id)
);

-- =====================================================================
-- Status engine guard: only valid transitions + automatic timestamps + audit
-- =====================================================================
CREATE TABLE order_status_transitions (
  from_status order_status NOT NULL,
  to_status   order_status NOT NULL,
  PRIMARY KEY (from_status, to_status)
);
INSERT INTO order_status_transitions VALUES
  ('PENDING','ACCEPTED'), ('PENDING','REJECTED'), ('PENDING','CANCELLED'),
  ('ACCEPTED','PREPARING'), ('ACCEPTED','CANCELLED'),
  ('PREPARING','PREPARED'),
  ('PREPARED','READY'),
  ('READY','SERVED');

CREATE OR REPLACE FUNCTION enforce_order_status() RETURNS trigger AS $$
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM order_status_transitions
                 WHERE from_status = OLD.status AND to_status = NEW.status) THEN
    RAISE EXCEPTION 'Invalid status transition % -> %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  CASE NEW.status
    WHEN 'ACCEPTED'  THEN NEW.accepted_at  := now();
    WHEN 'PREPARING' THEN NEW.preparing_at := now();
    WHEN 'PREPARED'  THEN NEW.prepared_at  := now();
    WHEN 'READY'     THEN NEW.ready_at     := now();
    WHEN 'SERVED'    THEN NEW.served_at    := now();
    ELSE                  NEW.closed_at    := now();   -- REJECTED / CANCELLED
  END CASE;

  INSERT INTO order_status_history(order_id, from_status, to_status, changed_by)
  VALUES (NEW.id, OLD.status, NEW.status, NULLIF(current_setting('app.staff_id', true), '')::int);

  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_order_status
BEFORE UPDATE OF status ON orders
FOR EACH ROW EXECUTE FUNCTION enforce_order_status();

CREATE OR REPLACE FUNCTION log_order_created() RETURNS trigger AS $$
BEGIN
  INSERT INTO order_status_history(order_id, from_status, to_status) VALUES (NEW.id, NULL, NEW.status);
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_order_created
AFTER INSERT ON orders
FOR EACH ROW EXECUTE FUNCTION log_order_created();

-- =====================================================================
-- Seed: 3 sections, 17 tables (menu + demo staff are seeded by the server)
-- =====================================================================
INSERT INTO sections(name, color) VALUES ('A','#2563eb'), ('B','#16a34a'), ('C','#ea580c');

INSERT INTO restaurant_tables(table_no, section_id, seats)
SELECT n, CASE WHEN n <= 6 THEN 1 WHEN n <= 12 THEN 2 ELSE 3 END, 4
FROM generate_series(1, 17) AS n;
