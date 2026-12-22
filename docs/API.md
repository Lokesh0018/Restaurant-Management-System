# API Reference (as built)

Base URL `/api` · JSON. Staff endpoints need `Authorization: Bearer <token>` from `/auth/login`. Customer endpoints need the table's QR key `k` (query string for GET, body for POST). Errors return `{ "error": "message" }` with 400 / 401 / 403 / 404 / 409.

## Customer (QR page)

| Method | Path | What it does |
|---|---|---|
| GET | `/public/info` | Restaurant name, currency, tax %, bill details (`address`, `phone`, `gstin`, `fssai`) and `upi` (true when a UPI ID is set) |
| GET | `/public/offers` | Offers running right now: `[{ id, title, detail }]` |
| GET | `/public/menu` | Categories with items and availability. Each item has `image_v` (photo version, `null` = no photo), `image_credit` / `image_source` (photographer, licence and source page of an openly licensed photo; `null` for your own photos) `ordered` (how many were ordered in the last 60 days), `options` (choice groups: `[{ name, required, multi, choices: [{ label, price }] }]`) and `stock_left` (portions left today, `null` = no limit) |
| GET | `/public/menu/:id/image?v=` | The dish photo, served from the database. Cached for a year: the `v` value changes whenever the photo does |
| GET | `/public/tables/:no?k=` | Table status (`INACTIVE`, `OPENED`, `ACTIVE`, `BILL_REQUESTED`, `PAID`), waiter, orders with live status, bill |
| POST | `/public/tables/:no/orders` | `{ k, items: [{ menuItemId, qty, note, options: [{ group, label }] }] }`. Each line costs price + its chosen choices. Refused if a required choice is missing or fewer portions are left than ordered; stock goes down and the dish sells out by itself at 0 (cancel or reject puts it back). Creates a **PENDING** order. The first order **opens the table** and auto-assigns a waiter. Returns 409 after the bill is requested |
| POST | `/public/tables/:no/orders/:id/cancel` | `{ k }`. Only while the order is still PENDING. If no other order is left, the table closes automatically |
| POST | `/public/tables/:no/call-waiter` | `{ k }`. Alerts the assigned waiter |
| POST | `/public/tables/:no/request-bill` | `{ k }`. Table → **BILL_REQUESTED**, new orders blocked, waiter alerted |
| GET | `/public/tables/:no/upi?k=` | For an issued bill: `{ link, qr, upiId, payee }`. `link` is a `upi://pay` link for the exact amount; `qr` a PNG data URL of the same link |
| POST | `/public/tables/:no/upi-paid` | `{ k }`. Guest says they paid by UPI: the waiter and manager are alerted to check and record it |
| POST | `/public/tables/:no/feedback` | `{ k, stars: 1–5, comment? }`. Rating for the visit just paid and closed (within 3 hours, once per visit). 2 stars or fewer alerts the manager |

## Staff login

| Method | Path | What it does |
|---|---|---|
| GET | `/auth/staff` | Names and roles for the login picker |
| POST | `/auth/login` | `{ staffId, pin }` → `{ token, user }` (14 h) |
| POST | `/shifts/clock-in` · `/shifts/clock-out` | Clock in assigns waiting tables to you; clock out hands your tables to others |

## Waiter

| Method | Path | What it does |
|---|---|---|
| GET | `/waiter/board` | My open tables with orders, bill and assignment (managers see all tables) |
| POST | `/assignments/:id/ack` | Acknowledge a new table (any confirm/serve/bill action also counts) |
| POST | `/orders/:id/confirm` | **PENDING → ACCEPTED**. Sends it to the kitchen. The first confirm makes the table **ACTIVE** |
| POST | `/orders/:id/serve` | **READY → SERVED** |
| POST | `/orders/:id/status` | `{ to: "CANCELLED", reason }` for a PENDING order |
| POST | `/sessions/:id/bill` | Generate the bill. Every order must be served or cancelled first. The best running offer is applied (`discount`, `offer_text`) and tax is charged on the amount after the discount |
| POST | `/sessions/:id/unlock` | Guests want more after asking for the bill: back to **ACTIVE**, unpaid bill discarded |
| POST | `/sessions/:id/payment` | `{ method: "cash" \| "upi" \| "card", ref? }` → bill and table **PAID** |
| POST | `/sessions/:id/close` | Table **CLOSED** → shows as **INACTIVE**; the next QR order starts a new visit |

Only the waiter assigned to the table (or a manager) can do these.

## Kitchen

| Method | Path | What it does |
|---|---|---|
| GET | `/kitchen/orders` | All PENDING…READY orders with items, table number and waiter |
| POST | `/orders/:id/status` | `{ to: "PREPARING" \| "PREPARED" \| "READY" \| "REJECTED", expectedFrom?, reason? }`. PREPARING is refused until the waiter has confirmed |
| POST | `/order-items/:id/done` | `{ done }`. Tick one item; when all are ticked the order becomes **PREPARED** |

## Manager

| Method | Path | What it does |
|---|---|---|
| GET | `/admin/overview` | 17 tables with live session, waiters with load and shift, today's orders, prep time and revenue |
| GET | `/admin/qr` | Printable QR code (PNG data URL) and link for every table |
| POST | `/admin/sessions/:id/reassign` | `{ waiterId }`. Manual override |
| POST | `/admin/staff/:id/clock-in` · `/clock-out` | Clock a waiter in or out |
| GET | `/admin/menu` | All menu items (not removed) with category |
| POST | `/admin/menu` | Add a food item: `{ name, categoryId, price, isVeg?, description?, station?: "kitchen" \| "bar", prepMinutes?, isAvailable? }` |
| PATCH | `/admin/menu/:id` | Edit any of the same fields, plus `options` and `stockLeft` (`null` = no limit, 0 = sold out). The chef may only send `{ isAvailable, stockLeft }` |
| DELETE | `/admin/menu/:id` | Remove from the menu. The item is archived, so past orders and bills keep it |
| PUT | `/admin/menu/:id/image` | Upload a dish photo: the body is the raw JPG, PNG or WebP file (max 1.5 MB, checked by its bytes). Replaces any earlier photo |
| DELETE | `/admin/menu/:id/image` | Remove the dish photo |
| GET · POST | `/admin/categories` | List categories with item counts · add one `{ name }` |
| GET · PUT | `/admin/settings` | Restaurant details printed on the bill and UPI payee: `{ restaurantName, address, phone, gstin, fssai, upiId, upiName, taxPercent }` |
| GET · POST | `/admin/offers` | List / add an offer: `{ title, kind: "percent" \| "flat", value, categoryId?, minBill?, days?: [0–6], startTime?, endTime?, isActive? }` |
| PUT · DELETE | `/admin/offers/:id` | Edit / remove an offer |
| GET | `/admin/reports?from=YYYY-MM-DD&to=YYYY-MM-DD` | Sales summary, payments, revenue by day and hour, every dish (sold, sales, cook time), staff performance (tables, orders, confirm and pick-up times, late orders, rating, revenue), kitchen times and guest ratings |

## Real-time events (Socket.IO)

Connect with `auth: { token }` (staff) or `auth: { tableNo, k }` (customer). The server puts each connection in its rooms. Screens refetch their data when an event arrives and after every reconnect, so nothing is missed.

| Event | Sent to | When |
|---|---|---|
| `order.created` | kitchen, admin, table, waiter | Customer placed an order |
| `order.status_changed` | kitchen, admin, table, waiter | Any status change |
| `order.ready` | waiter | Order is READY: pick it up |
| `waiter.assigned` / `waiter.unassigned` | waiter | Table given to / taken from you |
| `table.changed` | kitchen, admin, table, waiter | Table status changed (opened, active, bill, paid) |
| `table.bill_requested` | waiter, admin | Customer tapped Request bill |
| `bill.issued` | table, waiter, admin | Bill generated (customer sees it on the phone) |
| `table.closed` | table, waiter, admin | Waiter closed the table, or `{ auto: true, rejected }` when it closed by itself because every order was rejected / cancelled |
| `table.call_waiter` | waiter, admin | Customer tapped Call waiter |
| `table.upi_paid` | waiter, admin | Guest tapped "I've paid by UPI" `{ tableNo, amount }` |
| `menu.changed` | everyone | Menu, stock or offers changed: screens reload the menu |
| `feedback` | admin | A guest left a rating |
| `menu.changed` | admin, kitchen, every customer page | Item added, edited, removed or sold out. Customer menus refresh by themselves |
| `alert` | admin (and kitchen/waiter when relevant) | SLA breached, re-assignment, no waiter on shift |
