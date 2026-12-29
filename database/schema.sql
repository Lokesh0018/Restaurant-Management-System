-- Restaurant Management System: MySQL schema (MySQL 8.0.16 or newer)
-- 17 tables · QR ordering · waiter confirms orders · KDS statuses · auto waiter assignment · bill via QR
-- The server runs this file once on an empty database (see server/src/db.js).
-- All times are stored in UTC. Booleans are TINYINT(1).

-- ---------- settings (single row) ----------
CREATE TABLE settings (
  id                      int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  restaurant_name         varchar(100) NOT NULL DEFAULT 'Euphoria Fine Dine',
  expo_enabled            boolean NOT NULL DEFAULT true,   -- false: PREPARED moves straight to READY
  sla_pending_min         int NOT NULL DEFAULT 2,          -- waiter hasn't confirmed
  sla_preparing_min       int NOT NULL DEFAULT 20,
  sla_ready_min           int NOT NULL DEFAULT 3,
  ack_timeout_sec         int NOT NULL DEFAULT 60,
  weight_active_orders    int NOT NULL DEFAULT 3,
  weight_ready_not_served int NOT NULL DEFAULT 2,
  weight_open_tables      int NOT NULL DEFAULT 1,
  tax_percent             decimal(5,2) NOT NULL DEFAULT 5.00,
  currency                varchar(8) NOT NULL DEFAULT '₹',
  tagline                 varchar(150) DEFAULT 'Multicuisine Restaurant · Indian · Chinese · Tandoori · Biryani',
  -- restaurant details printed on the bill, UPI for paying from the phone, time zone for offers and reports
  address                 varchar(200),
  phone                   varchar(40),
  gstin                   varchar(20),
  fssai                   varchar(20),
  upi_id                  varchar(256),
  upi_name                varchar(100),
  google_review_url       varchar(300),            -- link to the restaurant's Google review form, shown after a guest rates
  -- network bill / KOT printer on the restaurant's LAN (ESC/POS over TCP); printer_auto prints each new bill
  printer_host            varchar(40),
  printer_port            int NOT NULL DEFAULT 9100,
  printer_paper           int NOT NULL DEFAULT 80,     -- paper width in mm: 58 or 80
  printer_auto            boolean NOT NULL DEFAULT false,
  options_reset_at        datetime NULL, -- when the demo dish options were removed (once per database)
  timezone                varchar(64) NOT NULL DEFAULT 'Asia/Kolkata'
);
INSERT INTO settings () VALUES ();

-- ---------- staff & shifts ----------
CREATE TABLE staff (
  id          int AUTO_INCREMENT PRIMARY KEY,
  name        varchar(100) NOT NULL,
  role        enum('SUPER_ADMIN','ADMIN','MANAGER','CHEF','EXPO','WAITER','CASHIER') NOT NULL,
  email       varchar(190) UNIQUE,         -- login (stored lower-case)
  phone       varchar(40),
  password_hash varchar(100) NOT NULL,     -- bcrypt
  is_active   boolean NOT NULL DEFAULT true,
  tokens_after datetime NULL,              -- sign-ins from before this time no longer work (super admin "sign out")
  created_at  datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
);

-- activity log: every sign-in (good and wrong passwords) and every change by staff or guests (super admin reads it)
CREATE TABLE activity_log (
  id        bigint AUTO_INCREMENT PRIMARY KEY,
  at        datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  staff_id  int NULL,
  email     varchar(190),
  action    varchar(40) NOT NULL,         -- login, login_failed, change, guest, staff.add, staff.edit, signout, backup
  detail    varchar(300),                 -- what was done, in words
  method    varchar(8),
  path      varchar(200),
  status    smallint,                     -- the answer's HTTP status (400+ = refused)
  ip        varchar(64),
  INDEX (at), INDEX (staff_id), INDEX (action)
);

CREATE TABLE shifts (
  id            int AUTO_INCREMENT PRIMARY KEY,
  staff_id      int NOT NULL,
  clock_in_at   datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  clock_out_at  datetime(6),
  on_break      boolean NOT NULL DEFAULT false,
  -- 1 while the shift is open, NULL once closed: the unique key allows one open shift per staff member
  open_flag     tinyint GENERATED ALWAYS AS (IF(clock_out_at IS NULL, 1, NULL)) STORED,
  UNIQUE KEY one_open_shift_per_staff (staff_id, open_flag),
  FOREIGN KEY (staff_id) REFERENCES staff(id)
);

-- ---------- floor ----------
CREATE TABLE restaurant_tables (
  id          int AUTO_INCREMENT PRIMARY KEY,
  table_no    int NOT NULL UNIQUE CHECK (table_no BETWEEN 1 AND 999),
  seats       int NOT NULL DEFAULT 4,
  is_active   boolean NOT NULL DEFAULT true,
  kind        enum('dine','parcel') NOT NULL DEFAULT 'dine' -- one hidden 'parcel' row holds every takeaway order
);

-- one session = one group's visit: opened by the first QR order, closed by the waiter after payment
CREATE TABLE table_sessions (
  id                 char(36) PRIMARY KEY DEFAULT (UUID()),
  table_id           int NOT NULL,
  kind               enum('dine','parcel') NOT NULL DEFAULT 'dine',
  parcel_no          int,                                -- takeaway: parcel number and who collects it
  customer_name      varchar(80),
  customer_phone     varchar(20),
  status             enum('OPENED','ACTIVE','BILL_REQUESTED','PAID','CLOSED') NOT NULL DEFAULT 'OPENED',
  waiter_id          int,                                -- sticky waiter for the whole visit
  opened_at          datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  activated_at       datetime(6),                        -- waiter confirmed first order
  bill_requested_at  datetime(6),
  paid_at            datetime(6),
  closed_at          datetime(6),
  closed_by          int,
  upi_claimed_at     datetime(6),                        -- guest says they paid by UPI; the waiter checks
  -- 1 while the visit is open: one open session per table (parcels: any number open at once)
  open_flag          tinyint GENERATED ALWAYS AS (IF(closed_at IS NULL AND kind = 'dine', 1, NULL)) STORED,
  UNIQUE KEY one_open_session_per_table (table_id, open_flag),
  FOREIGN KEY (table_id) REFERENCES restaurant_tables(id),
  FOREIGN KEY (waiter_id) REFERENCES staff(id),
  FOREIGN KEY (closed_by) REFERENCES staff(id)
);

-- ---------- menu ----------
CREATE TABLE menu_categories (
  id         int AUTO_INCREMENT PRIMARY KEY,
  name       varchar(60) NOT NULL,
  sort_order int NOT NULL DEFAULT 0
);

CREATE TABLE menu_items (
  id            int AUTO_INCREMENT PRIMARY KEY,
  category_id   int NOT NULL,
  name          varchar(100) NOT NULL,
  description   varchar(300),
  price         decimal(10,2) NOT NULL CHECK (price >= 0),
  is_veg        boolean NOT NULL DEFAULT true,
  gst_applicable boolean NOT NULL DEFAULT true,  -- off: no GST on this dish
  prep_minutes  int NOT NULL DEFAULT 15,
  station       varchar(20) NOT NULL DEFAULT 'kitchen',
  image_url     varchar(500),
  is_available  boolean NOT NULL DEFAULT true,
  is_archived   boolean NOT NULL DEFAULT false,   -- removed from the menu; kept for old orders
  -- dish options: [{ "name": "Spice", "required": true, "multi": false, "choices": [{ "label": "Hot", "price": 0 }] }]
  options       json NOT NULL DEFAULT (JSON_ARRAY()),
  -- portions left today; NULL = no limit. Reaching 0 marks the dish sold out.
  stock_left    int CHECK (stock_left IS NULL OR stock_left >= 0),
  FOREIGN KEY (category_id) REFERENCES menu_categories(id)
);

-- Dish photos, stored in the database itself (no separate file storage to back up).
-- One photo per menu item; updated_at doubles as the cache-busting version in image URLs.
CREATE TABLE menu_images (
  menu_item_id  int PRIMARY KEY,
  mime          varchar(20) NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  data          mediumblob NOT NULL,
  credit        varchar(300),          -- photographer + licence for openly licensed photos
  source_url    varchar(500),          -- where the photo came from (licence page / original)
  updated_at    datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE
);

-- ---------- orders ----------
CREATE TABLE orders (
  id               char(36) PRIMARY KEY DEFAULT (UUID()),
  order_no         int NOT NULL AUTO_INCREMENT UNIQUE,   -- starts at 1001 (see AUTO_INCREMENT below)
  table_session_id char(36) NOT NULL,
  table_id         int NOT NULL,
  status           enum('PENDING','ACCEPTED','PREPARING','PREPARED','READY','SERVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  customer_note    varchar(300),
  subtotal         decimal(10,2) NOT NULL DEFAULT 0,
  confirmed_by     int,                                  -- waiter who confirmed (PENDING -> ACCEPTED)
  status_reason    varchar(300),
  sla_alerted      json NOT NULL DEFAULT (JSON_ARRAY()), -- statuses that already raised a "too slow" alert
  created_at       datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  accepted_at      datetime(6),
  preparing_at     datetime(6),
  prepared_at      datetime(6),
  ready_at         datetime(6),
  served_at        datetime(6),
  closed_at        datetime(6),
  KEY orders_status_idx (status),
  KEY orders_session_idx (table_session_id),
  FOREIGN KEY (table_session_id) REFERENCES table_sessions(id),
  FOREIGN KEY (table_id) REFERENCES restaurant_tables(id),
  FOREIGN KEY (confirmed_by) REFERENCES staff(id)
) AUTO_INCREMENT = 1001;

CREATE TABLE order_items (
  id            bigint AUTO_INCREMENT PRIMARY KEY,
  order_id      char(36) NOT NULL,
  menu_item_id  int NOT NULL,
  name_snapshot varchar(100) NOT NULL,
  unit_price    decimal(10,2) NOT NULL,
  qty           int NOT NULL CHECK (qty > 0 AND qty <= 50),
  note          varchar(200),
  station       varchar(20) NOT NULL DEFAULT 'kitchen',
  is_done       boolean NOT NULL DEFAULT false,
  done_at       datetime(6),
  -- what the guest picked: [{ "group": "Spice", "label": "Hot", "price": 0 }]
  options       json NOT NULL DEFAULT (JSON_ARRAY()),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (menu_item_id) REFERENCES menu_items(id)
);

-- ---------- status audit ----------
CREATE TABLE order_status_history (
  id          bigint AUTO_INCREMENT PRIMARY KEY,
  order_id    char(36) NOT NULL,
  from_status enum('PENDING','ACCEPTED','PREPARING','PREPARED','READY','SERVED','REJECTED','CANCELLED'),
  to_status   enum('PENDING','ACCEPTED','PREPARING','PREPARED','READY','SERVED','REJECTED','CANCELLED') NOT NULL,
  changed_by  int,                            -- NULL = system / customer
  changed_at  datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (changed_by) REFERENCES staff(id)
);

-- ---------- waiter assignment (one per table visit, re-assignments add rows) ----------
CREATE TABLE waiter_assignments (
  id               bigint AUTO_INCREMENT PRIMARY KEY,
  table_session_id char(36) NOT NULL,
  waiter_id        int NOT NULL,
  reason           enum('claim','auto','manual','reassign_timeout','reassign_clockout','clock_in') NOT NULL,  -- 'claim' = waiter accepted it; the rest are from older versions
  score            decimal(10,2),
  assigned_at      datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  acknowledged_at  datetime(6),
  timed_out_at     datetime(6),
  assigned_by      int,
  FOREIGN KEY (table_session_id) REFERENCES table_sessions(id) ON DELETE CASCADE,
  FOREIGN KEY (waiter_id) REFERENCES staff(id),
  FOREIGN KEY (assigned_by) REFERENCES staff(id)
);

-- live load per on-shift waiter (used by the assignment engine)
CREATE VIEW waiter_load AS
SELECT s.id AS waiter_id,
       s.name,
       (SELECT COUNT(*) FROM orders o JOIN table_sessions ts ON ts.id = o.table_session_id
         WHERE ts.waiter_id = s.id AND o.status IN ('PENDING','ACCEPTED','PREPARING','PREPARED')) AS active_orders,
       (SELECT COUNT(*) FROM orders o JOIN table_sessions ts ON ts.id = o.table_session_id
         WHERE ts.waiter_id = s.id AND o.status = 'READY') AS ready_not_served,
       (SELECT COUNT(*) FROM table_sessions ts WHERE ts.waiter_id = s.id AND ts.closed_at IS NULL) AS open_tables,
       (SELECT MAX(assigned_at) FROM waiter_assignments wa WHERE wa.waiter_id = s.id) AS last_assigned_at
FROM staff s
JOIN shifts sh ON sh.staff_id = s.id AND sh.clock_out_at IS NULL AND NOT sh.on_break
WHERE s.role = 'WAITER' AND s.is_active;

-- ---------- billing ----------
CREATE TABLE bills (
  id               char(36) PRIMARY KEY DEFAULT (UUID()),
  bill_no          int NOT NULL AUTO_INCREMENT UNIQUE,
  table_session_id char(36) NOT NULL UNIQUE,
  status           enum('ISSUED','PAID') NOT NULL DEFAULT 'ISSUED',
  subtotal         decimal(10,2) NOT NULL,
  tax              decimal(10,2) NOT NULL,
  taxable          decimal(10,2),              -- food (after discounts) GST was charged on
  total            decimal(10,2) NOT NULL,
  discount         decimal(10,2) NOT NULL DEFAULT 0,
  offer_text       varchar(100),
  offer_discount   decimal(10,2) NOT NULL DEFAULT 0, -- the running offer's part of discount
  extra_discount   decimal(10,2) NOT NULL DEFAULT 0, -- the manager's own discount (part of discount)
  extra_kind       varchar(10),                -- percent / amount
  extra_value      decimal(10,2),
  extra_note       varchar(60),
  issued_by        int,
  issued_at        datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  payment_method   varchar(20),                -- cash / upi / card
  payment_ref      varchar(80),
  payment_split    text,                       -- split payment: JSON [{method, amount, ref}], payment_method = 'split'
  paid_at          datetime(6),
  paid_recorded_by int,
  FOREIGN KEY (table_session_id) REFERENCES table_sessions(id),
  FOREIGN KEY (issued_by) REFERENCES staff(id),
  FOREIGN KEY (paid_recorded_by) REFERENCES staff(id)
);

-- ---------- offers (happy hour, % off a category, flat off over a bill amount) ----------
CREATE TABLE offers (
  id          int AUTO_INCREMENT PRIMARY KEY,
  title       varchar(80) NOT NULL,
  kind        varchar(10) NOT NULL CHECK (kind IN ('percent', 'flat')),
  value       decimal(10,2) NOT NULL CHECK (value > 0),
  category_id int,                                        -- NULL = whole bill
  min_bill    decimal(10,2) NOT NULL DEFAULT 0,
  days        json NOT NULL DEFAULT (JSON_ARRAY()),       -- 0 = Sunday … 6 = Saturday; empty = every day
  start_time  time,                                       -- both NULL = all day
  end_time    time,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE CASCADE
);

-- ---------- star rating + comment from the thank-you screen (one per visit) ----------
CREATE TABLE feedback (
  id               int AUTO_INCREMENT PRIMARY KEY,
  table_session_id char(36) NOT NULL UNIQUE,
  table_no         int NOT NULL,
  waiter_id        int,
  stars            int NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment          varchar(500),
  created_at       datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (table_session_id) REFERENCES table_sessions(id),
  FOREIGN KEY (waiter_id) REFERENCES staff(id)
);

-- =====================================================================
-- Status engine guard: only valid transitions + automatic timestamps + audit
-- =====================================================================
CREATE TABLE order_status_transitions (
  from_status enum('PENDING','ACCEPTED','PREPARING','PREPARED','READY','SERVED','REJECTED','CANCELLED') NOT NULL,
  to_status   enum('PENDING','ACCEPTED','PREPARING','PREPARED','READY','SERVED','REJECTED','CANCELLED') NOT NULL,
  PRIMARY KEY (from_status, to_status)
);
INSERT INTO order_status_transitions VALUES
  ('PENDING','ACCEPTED'), ('PENDING','REJECTED'), ('PENDING','CANCELLED'),
  ('ACCEPTED','PREPARING'), ('ACCEPTED','CANCELLED'),
  ('PREPARING','PREPARED'),
  ('PREPARED','READY'),
  ('READY','SERVED');

-- @app_staff_id is set by the server (txAs in server/src/db.js) to the staff member making the change.
CREATE TRIGGER trg_order_status
BEFORE UPDATE ON orders
FOR EACH ROW
BEGIN
  IF NEW.status <> OLD.status THEN
    IF NOT EXISTS (SELECT 1 FROM order_status_transitions
                   WHERE from_status = OLD.status AND to_status = NEW.status) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Invalid order status transition';
    END IF;

    CASE NEW.status
      WHEN 'ACCEPTED'  THEN SET NEW.accepted_at  = CURRENT_TIMESTAMP(6);
      WHEN 'PREPARING' THEN SET NEW.preparing_at = CURRENT_TIMESTAMP(6);
      WHEN 'PREPARED'  THEN SET NEW.prepared_at  = CURRENT_TIMESTAMP(6);
      WHEN 'READY'     THEN SET NEW.ready_at     = CURRENT_TIMESTAMP(6);
      WHEN 'SERVED'    THEN SET NEW.served_at    = CURRENT_TIMESTAMP(6);
      ELSE                  SET NEW.closed_at    = CURRENT_TIMESTAMP(6);   -- REJECTED / CANCELLED
    END CASE;

    INSERT INTO order_status_history(order_id, from_status, to_status, changed_by)
    VALUES (NEW.id, OLD.status, NEW.status, NULLIF(@app_staff_id, ''));
  END IF;
END;

CREATE TRIGGER trg_order_created
AFTER INSERT ON orders
FOR EACH ROW
  INSERT INTO order_status_history(order_id, from_status, to_status) VALUES (NEW.id, NULL, NEW.status);

-- =====================================================================
-- Seed: 17 tables (menu + demo staff are seeded by the server)
-- =====================================================================
INSERT INTO restaurant_tables(table_no, seats) VALUES
  (1, 4), (2, 4), (3, 4), (4, 4), (5, 4), (6, 4), (7, 4), (8, 4), (9, 4),
  (10, 4), (11, 4), (12, 4), (13, 4), (14, 4), (15, 4), (16, 4), (17, 4);

-- what the restaurant spends (Admin → Expenses); Reports subtract it from sales
CREATE TABLE expenses (
  id          int AUTO_INCREMENT PRIMARY KEY,
  spent_on    date NOT NULL,
  category    varchar(30) NOT NULL,            -- ingredients / salaries / rent / utilities / gas / maintenance / packaging / marketing / other
  amount      decimal(12,2) NOT NULL,
  method      varchar(10) NOT NULL DEFAULT 'cash', -- cash / upi / card / bank
  paid_by     varchar(100),                    -- who paid it (owner, manager…)
  paid_to     varchar(100),
  note        varchar(300),
  created_by  int NULL,
  updated_by  int NULL,
  created_at  datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at  datetime(6) NULL ON UPDATE CURRENT_TIMESTAMP(6),
  INDEX (spent_on), INDEX (category)
);
