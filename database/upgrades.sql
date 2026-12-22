-- Restaurant Management System: additions on top of schema.sql (safe to run again and again).
-- server/src/db.js runs this file on every start, so older databases get the new columns and tables.

-- restaurant details printed on the bill, UPI for paying from the phone, time zone for offers and reports
ALTER TABLE settings ADD COLUMN IF NOT EXISTS address  text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS phone    text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS gstin    text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS fssai    text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS upi_id   text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS upi_name text;
ALTER TABLE settings ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Asia/Kolkata';

-- dish options: [{ "name": "Spice", "required": true, "multi": false, "choices": [{ "label": "Hot", "price": 0 }] }]
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '[]';
-- portions left today; NULL = no limit. Reaching 0 marks the dish sold out.
ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS stock_left int CHECK (stock_left IS NULL OR stock_left >= 0);
-- what the guest picked: [{ "group": "Spice", "label": "Hot", "price": 0 }]
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '[]';

-- offers (happy hour, % off a category, flat off over a bill amount)
CREATE TABLE IF NOT EXISTS offers (
  id          serial PRIMARY KEY,
  title       text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('percent', 'flat')),
  value       numeric(10,2) NOT NULL CHECK (value > 0),
  category_id int REFERENCES menu_categories(id) ON DELETE CASCADE,  -- NULL = whole bill
  min_bill    numeric(10,2) NOT NULL DEFAULT 0,
  days        int[] NOT NULL DEFAULT '{}',                           -- 0 = Sunday … 6 = Saturday; empty = every day
  start_time  time,                                                  -- both NULL = all day
  end_time    time,
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE bills ADD COLUMN IF NOT EXISTS discount   numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE bills ADD COLUMN IF NOT EXISTS offer_text text;

-- guest says they paid by UPI; the waiter checks the money arrived and records it
ALTER TABLE table_sessions ADD COLUMN IF NOT EXISTS upi_claimed_at timestamptz;

-- star rating + comment from the thank-you screen (one per visit)
CREATE TABLE IF NOT EXISTS feedback (
  id               serial PRIMARY KEY,
  table_session_id uuid NOT NULL UNIQUE REFERENCES table_sessions(id),
  table_no         int NOT NULL,
  waiter_id        int REFERENCES staff(id),
  stars            int NOT NULL CHECK (stars BETWEEN 1 AND 5),
  comment          text,
  created_at       timestamptz NOT NULL DEFAULT now()
);
