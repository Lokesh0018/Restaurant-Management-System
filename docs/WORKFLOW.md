# Workflows

![Order workflow](../diagrams/02-order-workflow.png)

## 1. End-to-end flow (one table visit)

| # | Who | Action | System does automatically |
|---|---|---|---|
| 1 | Customer | Scans the QR code on Table N (1–17) | Verifies the signed key, shows the menu |
| 2 | Customer | Adds items and notes, presses **Place order** | `POST /orders` → order **PENDING**. If the table had no open session, a session is created and the table becomes **OPENED** |
| 3 | System | Auto-assigns a waiter to the table (see §4) | Waiter gets a push "Table N opened". The same waiter keeps the table for the whole visit |
| 4 | Kitchen + waiter | Both see the order with **food items and table number** | KDS shows the card greyed, "Waiting for waiter confirm", with no Start button |
| 5 | Waiter | Re-checks the order with the customer at the table, taps **Confirm order** | → **ACCEPTED**. If it's the table's first confirmed order, the table becomes **ACTIVE**. The KDS card unlocks |
| 6 | Chef | Taps **Start** | → **PREPARING**, customer sees "Being prepared" |
| 7 | Chef | Ticks items, taps **Done** | → **PREPARED** (automatic once every item is ticked) |
| 8 | Head chef / expo | Checks plating at the pass, taps **Ready** | → **READY**, the waiter gets "Pick up Table N" |
| 9 | Waiter | Delivers the food, taps **Served** | → **SERVED**, the card leaves the KDS, customer sees "Served ✓" |
| 10 | Customer | **Orders more at any time** (table OPENED or ACTIVE) | Each new order is PENDING again and needs the waiter's confirm. It goes to the same waiter |
| 11 | Customer | Taps **Request bill** on the QR page | Table → **BILL_REQUESTED**, waiter notified, new orders blocked |
| 12 | Waiter | Checks that every order is served or cancelled, taps **Give bill** | Bill created (items + tax = total, status **ISSUED**), shown on the customer's phone (and printable) |
| 13 | Customer → waiter | Customer pays (cash / UPI / card), waiter taps **Record payment** | Bill **PAID**, table **PAID** |
| 14 | Waiter | Taps **Close table** | Session archived, table **INACTIVE**, QR ready for the next guests |

## 2. Order status state machine

![Status lifecycle](../diagrams/03-order-status-lifecycle.png)

```mermaid
stateDiagram-v2
    [*] --> PENDING: customer submits (system)
    PENDING --> ACCEPTED: waiter confirms at table (or manager)
    PENDING --> REJECTED: item unavailable
    PENDING --> CANCELLED: customer/manager cancels
    ACCEPTED --> PREPARING: chef starts
    ACCEPTED --> CANCELLED: cancel before cooking
    PREPARING --> PREPARED: all items done
    PREPARED --> READY: expo check (auto if no expo)
    READY --> SERVED: waiter delivers
    SERVED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
```

### Transition rules (enforced by the Status Engine)

| From → To | Allowed roles | Auto? | Side effects |
|---|---|---|---|
| — → PENDING | system | ✅ on submit | stamp `created_at`. If this is the table's first order, open the session (table **OPENED**) and assign a waiter. KDS chime, card greyed "waiting for waiter confirm" |
| PENDING → ACCEPTED | **assigned waiter**, manager | — (always manual) | stamp `accepted_at`, table OPENED → **ACTIVE** on the first confirm, KDS card unlocks "start cooking", customer notified |
| ACCEPTED → PREPARING | chef | — | stamp `preparing_at`, start prep SLA timer |
| PREPARING → PREPARED | chef | ✅ when all `order_items` are ticked done | stamp `prepared_at` |
| PREPARED → READY | head chef / expo | ✅ if `expo_enabled = false` | stamp `ready_at`, push to waiter, start pickup SLA timer |
| READY → SERVED | assigned waiter, manager | — | stamp `served_at`, remove from KDS, update waiter load |
| PENDING/ACCEPTED → CANCELLED | manager, customer (PENDING only) | — | reason required, notify all |
| PENDING → REJECTED | manager, chef | — | reason required, notify customer |

Anything else is **rejected with HTTP 409**. That includes a chef trying to start a PENDING order, skipping steps, and going backwards. A manager may use a separate "void" action with a reason.

Status engine pseudocode:

```ts
const NEXT: Record<Status, Status[]> = {
  PENDING:   ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED:  ['PREPARING', 'CANCELLED'],
  PREPARING: ['PREPARED'],
  PREPARED:  ['READY'],
  READY:     ['SERVED'],
  SERVED: [], REJECTED: [], CANCELLED: [],
};

async function changeStatus(orderId, to, actor, expectedFrom) {
  return db.tx(async (tx) => {
    const order = await tx.orders.lockById(orderId);            // SELECT ... FOR UPDATE
    if (expectedFrom && order.status !== expectedFrom) throw Conflict('already moved');
    if (!NEXT[order.status].includes(to)) throw Conflict(`${order.status} → ${to} not allowed`);
    if (!canRoleSet(actor, to, order)) throw Forbidden();       // ACCEPTED: assigned waiter or manager only
    await tx.orders.update(orderId, { status: to, [`${to.toLowerCase()}_at`]: now() });
    await tx.orderStatusHistory.insert({ orderId, from: order.status, to, by: actor.id });
    if (to === 'ACCEPTED') await tx.tableSessions.activateIfOpened(order.tableSessionId);
    afterCommit(() => events.publish('order.status_changed', { orderId, from: order.status, to }));
    applyAutoTransitions(orderId, to);   // e.g. PREPARED → READY when expo disabled
  });
}
```

### SLA timers (defaults, editable in Admin)

| Timer | Default | Action |
|---|---|---|
| Pending, not confirmed by the waiter | 2 min | Re-notify the waiter. At 4 min, alert the manager |
| Preparing too long | 20 min, or the item's `prep_minutes` × 1.5 | Card turns red, manager alerted |
| Ready, not served | 3 min | Re-notify the waiter. At 5 min, re-assign and alert the manager |
| Bill requested, not given | 5 min | Re-notify the waiter, then alert the manager |
| Waiter didn't acknowledge a new table | 60 s | Auto re-assign to the next best waiter |

These run as **BullMQ delayed jobs**. When a job fires it checks that the order or table is *still* in that state; if not, it does nothing.

## 3. Table lifecycle and billing

![Table lifecycle and billing](../diagrams/06-table-lifecycle-and-billing.png)

```mermaid
stateDiagram-v2
    [*] --> INACTIVE
    INACTIVE --> OPENED: first order placed via table QR (system, waiter auto-assigned)
    OPENED --> ACTIVE: waiter confirms first order
    OPENED --> OPENED: more orders
    ACTIVE --> ACTIVE: more orders (each needs waiter confirm)
    ACTIVE --> BILL_REQUESTED: customer taps Request bill (QR)
    BILL_REQUESTED --> ACTIVE: waiter unlocks (guests want more)
    BILL_REQUESTED --> PAID: waiter gives bill + records payment
    PAID --> INACTIVE: waiter taps Close table
    OPENED --> INACTIVE: every order rejected or cancelled (automatic)
    ACTIVE --> INACTIVE: every order rejected or cancelled (automatic)
```

| Table status | Customer QR page | Waiter can |
|---|---|---|
| **INACTIVE** (no open session) | Menu, place order | — |
| **OPENED** | Order more, live status | Confirm order (→ ACTIVE) |
| **ACTIVE** | Order more, live status, **Request bill** | Confirm new orders, serve |
| **BILL_REQUESTED** | Bill amount, ordering off | Give bill (only when all orders are SERVED or CANCELLED), unlock ordering |
| **PAID** | Thank you, receipt | **Close table** → INACTIVE |

Billing rules:
- Requesting the bill locks new orders for that table. The waiter can unlock it if the guests want more.
- **Give bill** is allowed only when every order in the session is SERVED or CANCELLED. The bill covers all orders of the session: items + tax − discount = total, status `ISSUED`.
- The customer sees the bill on their phone; the waiter can also print it.
- **Record payment** stores the method (cash / UPI / card) and a reference → bill `PAID`, table `PAID`.
- **Close table** archives the session (`closed_at`). The next scan of that QR starts a fresh visit.
- **Automatic close:** when the last open order of a visit is rejected or cancelled and nothing was ever served, there is nothing to bill, so the table closes by itself (INACTIVE). The waiter and admin get a note; the guest stays on the menu (with a "sorry" message if the kitchen rejected) and can order again, which opens a fresh visit. On start-up the server also closes any table left in that state.
- **Leaving and scanning again** continues the same visit (orders, waiter and bill are on the server, keyed by table). The unplaced cart is saved on the phone per table (`localStorage` key `rms.cart.<table>`), restored with a short note, cleared when the order is placed or the table closes, and dropped after 3 hours.
- **Every cancel / reject asks "Are you sure?" first**, showing the items. The safe "keep" button is the big, focused one; tapping outside or Escape also keeps the order. Staff give a reason (quick-pick chips); the kitchen and admin must.
- Only the assigned waiter or a manager can give the bill, record payment or close the table.

## 4. Automatic waiter assignment

![Waiter assignment](../diagrams/04-waiter-auto-assignment.png)

Assignment runs **when a table is opened** (its first order). Later orders in the same visit go to the same waiter.

### Default floor setup for 17 tables

| Section | Tables | Demo waiters |
|---|---|---|
| A | 1–6 | Waiter W1, Waiter W4 |
| B | 7–12 | Waiter W2, Waiter W5 |
| C | 13–17 | Waiter W3, Waiter W6 |

Which waiters cover which sections is set in Admin → Waiters (tap the section letters). A waiter can cover several sections.

**Round robin:** every new table goes to the next waiter in turn among the section's waiters who are on shift, so new tables are shared equally (W1 → W4 → W1 → W4 …). If nobody from that section is on shift, the table goes to the next in turn among all on-shift waiters.

### Algorithm

```ts
async function assignWaiter(order) {
  const session = await getTableSession(order.tableSessionId);

  // 1. Sticky: one waiter per table visit
  if (session.waiterId && await isOnShift(session.waiterId)) return assign(order, session.waiterId, 'sticky');

  // 2. Pool: on-shift waiters of this table's section, else everyone on shift
  let pool = await onShiftWaiters({ sectionId: order.table.sectionId });
  if (pool.length === 0) pool = await onShiftWaiters({});
  if (pool.length === 0) return queueUnassigned(order); // alert manager

  // 3. Round robin: the waiter whose last table was given out longest ago goes next
  //    (never had one → first; tie → lowest staff id). An advisory lock makes two
  //    tables opened at the same moment take consecutive turns.
  pool.sort((a, b) => (a.lastAssignedAt ?? 0) - (b.lastAssignedAt ?? 0) || a.id - b.id);
  const chosen = pool[0];

  return assign(order, chosen.id, 'auto');                   // saves on the session, pushes, starts the 60 s ack timer
}

// fires 60 s after assign() unless the waiter tapped Acknowledge
async function onAckTimeout(assignmentId) {
  const a = await getAssignment(assignmentId);
  if (a.acknowledgedAt) return;
  await markTimedOut(a);
  await assignWaiter(a.order, { exclude: [a.waiterId] });    // next in turn (max 2 hand-overs, then manager)
  notifyManager(`Table ${a.order.tableNo}: ${a.waiterName} didn't respond, re-assigned`);
}
```

### Why this design
- **Sticky per visit:** guests deal with one waiter, who confirms their orders and handles the bill.
- **Section first:** waiters stay near their tables, which means less walking.
- **Round robin:** new tables are shared equally between the waiters of a section, so nobody is skipped or overloaded. The Waiters tab shows who is next in each section and how many tables each waiter got today.
- **Acknowledge + timeout:** a table assigned to a waiter on break never stalls.
- **Manager override:** the floor view supports drag and drop. Overrides are saved as `reason = 'manual'`.

## 5. Edge cases

| Situation | Handling |
|---|---|
| Customer orders again from the same table | New PENDING order, same session, **same waiter**, who confirms it again |
| Two phones at one table | Both join `table:N`. Orders are merged on the bill and each order is tracked separately |
| Waiter confirms but the customer changes their mind | Before PREPARING, the waiter or manager cancels with a reason |
| Item runs out after ordering | Chef rejects the item. Customer is notified and offered a substitute; the rest of the order continues |
| Large order with drinks and food | Item-level ticks per station (bar / kitchen). The order becomes PREPARED only when all items are done |
| Bill requested while food is still cooking | The bill request is recorded, but **Give bill** stays disabled until every order is SERVED or CANCELLED |
| Guests want more after requesting the bill | Waiter taps **Unlock ordering** → table back to ACTIVE |
| KDS loses Wi-Fi | Auto-reconnect and re-sync. Optional ticket printer fallback after 30 s |
| Waiter clocks out with open tables | Their open tables are re-assigned with the same algorithm; the manager confirms |
| No waiters on shift | Orders wait as PENDING (nobody can confirm them), and the manager is alerted and can confirm instead |
| Someone scans a QR code from home | Orders stay PENDING until the waiter confirms at the table, so fake orders never reach the kitchen. Orders are also rate-limited |
| Table left without paying | Manager can close the session with the reason "walk-out"; the bill stays unpaid for reporting |
