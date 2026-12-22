# Restaurant Management System: QR Ordering, Kitchen Display and Auto Waiter Assignment

A restaurant system for **17 tables** where:

1. **Customers order by scanning a QR code** on their table. No app install is needed. The first order **opens the table**.
2. **The table is automatically assigned to a waiter** based on section and current workload. The same waiter keeps the table for the whole visit.
3. **The waiter confirms each order at the table**, which sends it to the kitchen and marks the table **Active**.
4. **The kitchen monitor (KDS) and the waiter app show every order** with its food items and table number.
5. **The order status is generated and tracked automatically:** Pending → Accepted → Preparing → Prepared → Ready → Served.
6. **Customers can order more at any time.** When they're done, they **request the bill through the QR page**. The waiter gives the bill, records the payment and **closes the table (Inactive)**.

| Status | Meaning | Set by |
|---|---|---|
| **Pending** | Order received, waiting for restaurant action | System (on submit) |
| **Accepted** | Restaurant accepted the order; the kitchen can now start | **Assigned waiter** confirms at the table (or a manager) |
| **Preparing** | Kitchen staff started preparing the food | Chef on KDS |
| **Prepared** | Food preparation completed | Chef on KDS (or auto when all items ticked) |
| **Ready** | Food is ready for serving or pickup | Head chef / expo (or auto if no expo) |
| **Served** | Food served to the customer | Assigned waiter |

| Table status | Meaning | Set by |
|---|---|---|
| **Inactive** | Table free, no open session | Waiter closes the table after payment. A table whose orders were **all rejected or cancelled** closes by itself |
| **Opened** | First order placed from the table's QR, waiter auto-assigned | System |
| **Active** | Waiter confirmed the first order; guests ordering and eating | Waiter |
| **Bill requested** | Customer tapped "Request bill"; new orders are blocked | Customer (QR page) |
| **Paid** | Waiter gave the bill and recorded the payment | Waiter |

## Diagrams

| # | Diagram | File |
|---|---|---|
| 1 | System architecture | [diagrams/01-system-architecture.png](diagrams/01-system-architecture.png) |
| 2 | End-to-end order workflow (swimlanes) | [diagrams/02-order-workflow.png](diagrams/02-order-workflow.png) |
| 3 | Order status lifecycle (state machine) | [diagrams/03-order-status-lifecycle.png](diagrams/03-order-status-lifecycle.png) |
| 4 | Automatic waiter assignment + 17-table floor plan | [diagrams/04-waiter-auto-assignment.png](diagrams/04-waiter-auto-assignment.png) |
| 5 | Kitchen Display screen mockup | [diagrams/05-kitchen-display-mockup.png](diagrams/05-kitchen-display-mockup.png) |
| 6 | Table lifecycle and billing | [diagrams/06-table-lifecycle-and-billing.png](diagrams/06-table-lifecycle-and-billing.png) |

Every diagram is also available as an editable `.svg` in the same folder.

![Architecture](diagrams/01-system-architecture.png)
![Workflow](diagrams/02-order-workflow.png)
![Status lifecycle](diagrams/03-order-status-lifecycle.png)
![Waiter assignment](diagrams/04-waiter-auto-assignment.png)
![Kitchen display](diagrams/05-kitchen-display-mockup.png)
![Table lifecycle and billing](diagrams/06-table-lifecycle-and-billing.png)

## Documents

| File | What's inside |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, tech stack, real-time design, security, deployment, hardware |
| [docs/WORKFLOW.md](docs/WORKFLOW.md) | Step-by-step order flow, status rules, waiter assignment algorithm, edge cases |
| [docs/API.md](docs/API.md) | REST endpoints and WebSocket events |
| [docs/DATABASE.md](docs/DATABASE.md) | Data model (ER diagram) and table descriptions |
| [docs/DEPLOY-HOSTINGER.md](docs/DEPLOY-HOSTINGER.md) | Going live on a Hostinger VPS: Docker, HTTPS, PINs, QR codes, backups, pgAdmin over SSH |
| [database/schema.sql](database/schema.sql) | PostgreSQL schema with the 17 tables, 3 sections and status rules seeded |

## Applications

| App | Address | User | Device |
|---|---|---|---|
| Customer web app | `/t/<table>?k=<key>` (from the QR code) | Diner | Own phone |
| Kitchen Display (KDS) | `/kds` | Chefs | Monitor or TV in the kitchen |
| Waiter app (PWA) | `/waiter` | Waiters | Own phone |
| Admin dashboard | `/admin` | Manager / owner | Laptop or tablet |

## Running it

Needs Node.js 20 or newer and Docker Desktop (for PostgreSQL and Redis).

Start the databases first (Docker Desktop must be running):

```powershell
docker compose up -d
```

```powershell
docker start my-redis
```

`docker compose` starts PostgreSQL 17 as container `rms-postgres` on port **5433** (5432 is taken by the PostgreSQL 18 installed on Windows), with its data in the Docker volume `rms-pgdata`. Redis is your existing `my-redis` container on 6379. Both restart with Docker Desktop.

Then the app:

```powershell
npm install
npm run build
npm start
```

Open http://localhost:4000. On first start the server creates the database, the 17 tables in 3 sections, a demo menu and these demo staff logins:

| Login | Role | PIN |
|---|---|---|
| Manager | Admin dashboard | 9999 |
| Chef | Kitchen display | 1111 |
| Waiter W1 / W2 / W3 | Waiter app (sections A / B / C) | 2001 / 2002 / 2003 |
| Waiter W4 / W5 / W6 | Waiter app (sections A / B / C) | 2004 / 2005 / 2006 |

The demo menu has 59 items in 8 categories (starters, soups, mains, rice & biryani, Chinese, breads, drinks, desserts), with descriptions and veg / non-veg marks. Every table's QR page shows the same menu. Change the PINs (`server/src/seed.js`) before real use.

**Managing the menu:** Admin → **Menu** → **+ Add food item** (name, category or a new category, price, veg / non-veg, description, kitchen or bar, prep time). Each item also has **Edit**, **Remove**, and an **Available / Sold out** switch, which the chef can use too. Changes show on customers' phones straight away.

**Dish photos:** in Admin → **Menu**, tap the photo square next to a dish to add or change its photo (the ✕ removes it). Photos are shrunk on the phone or PC first and **stored in the database** (table `menu_images`), so the normal database backup covers them too. The demo dishes come with real photos in `database/menu-photos/` (one file per dish, named like `paneer-tikka.jpg`), loaded automatically on a database that has no photos yet. They are openly licensed photos from Wikimedia Commons (no AI images). Their licences ask for credit, so `database/menu-photos/credits.json` stores each photographer and licence, and the customer menu lists them under **Photo credits** at the bottom. A photo you upload yourself has no credit line. Replace the demo photos with your own dishes' photos before going live: they show the dish, not your plating. To load a folder of photos yourself: `npm run import-photos -- <folder>` (add `--missing` to fill only dishes without one).

**Look and feel:** every page uses the slate + teal admin theme (colours in `web/src/styles.css`), the Inter font and Lucide icons, both bundled with the app (no outside font or icon servers). Animations are short and switch off when a phone or PC asks for reduced motion.

**Staff login:** pick your name, then type your staff code (the PIN) into the code boxes under a turning globe of digits. On a demo install the screen lists the demo codes; it logs in by itself once 4 digits are typed. A wrong code shakes the boxes and clears them. No email is used anywhere.

**Thank-you screen:** when the bill is paid and the table closes, the guest's phone shows an animated "Thank you for visiting!" screen. To preview it, open a closed table's QR link with `&thanks` added to the end.

**Customer menu:** search, a banner with the most-ordered dish, category buttons, a "Popular right now" row (the most-ordered dishes of the last 60 days, from real orders) and a photo card for every dish.

**Waiter assignment (round robin):** each new table goes to the next on-shift waiter of its section in turn (A: W1 → W4 → W1 …), so tables are shared equally. That waiter keeps the table until it's closed. If nobody from the section is on shift, it rotates among all on-shift waiters. Admin → **Waiters** shows who is next in each section, how many tables each waiter got today, and lets you change which sections a waiter covers.

To add any missing demo menu items and demo waiters to an existing database (it changes nothing that's already there):

```powershell
npm run seed:demo
```

**Try the whole flow:**
1. Waiter app → log in as W1 → **Clock in** (only clocked-in waiters get tables).
2. Admin → **QR codes** → "open link" for Table 3. This is the customer's phone view. Add items → **Place order**. The table becomes **Opened** and goes to the next section-A waiter in turn (W1 if W1 is the only one from section A on shift).
3. Waiter app → **Confirm order → kitchen**. The table becomes **Active** and the order **Accepted**.
4. Kitchen display → **START** → tick items or **DONE** → **READY**. The waiter gets "pick up".
5. Waiter app → **Mark served**. The customer can order more at any time; each new order needs the waiter's confirm again.
6. Customer → **Request bill**. Waiter → **Give bill** → payment **CASH / UPI / CARD** → **Close table**. The table is **Inactive** again.

**Leaving and scanning again continues the visit.** Placed orders, the waiter and the bill live on the server, so any phone that scans the table QR picks them up. Items still in the cart are saved on that phone for that table and come back after scanning again; the saved cart is cleared when the order is placed or the table closes, and forgotten after 3 hours.

**Cancel and reject always ask "Are you sure?"** (customer, waiter, kitchen and admin). The big button keeps the order; tapping outside the box keeps it too. Only the red "Yes, cancel" button cancels. Staff pick or type a reason; the kitchen must give one to reject.

**Configuration** (`.env`, see `.env.example`):
- `DATABASE_URL` + `POSTGRES_PASSWORD`: already set in `.env` for the Docker PostgreSQL (generated password, keep `.env` private). Clear `DATABASE_URL` to fall back to a built-in embedded PostgreSQL (PGlite) in `server/.data`, with no Docker needed.
- `REDIS_URL`: turns on BullMQ delayed jobs (SLA alerts, 60 s acknowledge) and the Socket.IO Redis adapter. On this PC `.env` points to the Docker container `my-redis` (`redis://localhost:6379`), so keep that container running (`docker start my-redis`). Leave it empty and timers and events run inside the one server process instead.
- `PUBLIC_URL`: the address printed in the QR codes. Use the PC's Wi-Fi IP (e.g. `http://192.168.1.20:4000`) so phones on the same Wi-Fi can open them.
- `JWT_SECRET`, `QR_SECRET`: generated random values are in `.env`. Changing `QR_SECRET` makes printed QR codes stop working.

**Look at the database:** `docker exec -it rms-postgres psql -U rms -d restaurant`

**Development** (hot reload): `npm run dev:server` and `npm run dev:web` in two terminals, then open http://localhost:5173.

## Going live

`deploy/` runs the whole system on one VPS with Docker: the app, PostgreSQL, Redis and Caddy (automatic HTTPS). Step-by-step for Hostinger: [docs/DEPLOY-HOSTINGER.md](docs/DEPLOY-HOSTINGER.md).

On a live install (`DEMO_MODE=false`, the default in production) staff get **random PINs printed once in the log** instead of 9999 / 1111 / 2001–2006, the home page shows no PINs, and 5 wrong PINs lock a login for 15 minutes. Change a PIN with `npm run set-pin -- "Manager" 482913` (on the server: `docker compose exec app node server/src/set-pin.js "Manager" 482913`).

## Project layout

```
server/src/
  index.js            HTTP server, static web, timer re-arm on start
  db.js               PostgreSQL (pg) or embedded PGlite, same API
  realtime.js         Socket.IO gateway, rooms: kitchen, waiter:{id}, table:{n}, admin
  scheduler.js        delayed jobs (BullMQ with Redis, in-process otherwise)
  auth.js             staff JWT + PIN, signed table QR keys
  routes/api.js       REST API
  services/orders.js      Order service + Status engine + SLA alerts
  services/assignment.js  Waiter assignment engine (round robin per section; 60 s acknowledge)
  services/tables.js      Table sessions + billing (bill, payment, close)
web/src/pages/        Customer.jsx, Kitchen.jsx, Waiter.jsx, Admin.jsx
server/src/set-pin.js change a staff PIN from the command line
Dockerfile            production image (builds the web screens, runs the server)
deploy/               VPS stack: docker-compose.yml, Caddyfile, .env.example, backup/restore/update scripts
database/schema.sql   schema, status transition guard, 17 tables
```

## Extras
- **Dish options**: spice level, half/full portion, extras, each with its own price. Set them per dish in Admin → Menu.
- **Stock left**: the chef or manager sets portions left (Kitchen → Stock, or Admin → Menu). Guests see "Only 3 left"; the dish sells out by itself at 0.
- **Offers**: percent or flat off, for the whole bill or one category, with minimum bill, days and hours (Admin → Offers). The best running offer is applied to the bill and shown as a banner on the menu.
- **UPI pay**: set your UPI ID in Admin → Settings. The guest's bill gets a "Pay with UPI" button and QR code for the exact amount. Money goes straight to your UPI ID with no gateway or fee; the waiter still checks it arrived and taps UPI.
- **Bill details**: address, phone, GSTIN and FSSAI from Admin → Settings are printed on the bill.
- **Ratings**: after the table closes, the thank-you screen asks for 1–5 stars and a comment. Low ratings alert the manager.
- **Languages**: the guest screens are in English, Hindi, Telugu and Tamil (picker in the header). Dish names stay as typed in the menu.
- **Reports**: Admin → Reports shows sales by day and hour, payments, best and slowest dishes, staff performance and guest comments, with a CSV download for Excel.
- **Kitchen tickets**: Print on each kitchen card, or turn on Auto-print to print when a waiter confirms. To print without the print dialog, open the kitchen screen in Chrome started with `--kiosk-printing` and set the ticket printer as default.

## Not built yet
- Web Push to locked phones: alerts currently need the waiter app open (sound + vibration).
- Online payment gateway: UPI goes straight to your UPI ID, and the waiter confirms every payment by hand.
- Moving or merging tables.
- Printed customer receipts (the bill is on the guest's phone).
#   R e s t a u r a n t - M a n a g e m e n t - S y s t e m  
 