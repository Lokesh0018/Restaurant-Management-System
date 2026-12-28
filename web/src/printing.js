// One-click printing through the print agent on the restaurant PC: bills go to the printer wired to that PC,
// kitchen slips to the kitchen (KOT) printer. When no agent is running (or no kitchen printer is set), the slip or
// bill opens in this device's print window instead, as before.
import { api } from './lib.js';
import { printSlipDialog, printReceiptHere } from './receiptPdf.js';

const busy = new Set(); // one send per slip or bill at a time, so a double tap never prints twice

function report(out, what, push) {
  if (out.status === 'done') push(`${what} printed`, 'ok');
  else if (out.status === 'failed') push(`${what} not printed: ${out.error || 'the printer did not print it'}`, 'error', 10000);
  else push(`${what} sent to the printer`, 'info');
}

/** Send a kitchen slip ({ place, who, ref, lines, by }) to the kitchen printer. */
export async function printKitchen(slip, { token, push }) {
  const key = `k:${slip.place}:${slip.ref}`;
  if (busy.has(key)) return;
  busy.add(key);
  try {
    report(await api('/print/kitchen', { method: 'POST', token, body: slip }), `Kitchen slip for ${slip.place}`, push);
  } catch (e) {
    if (e.code !== 'PRINT_OFFLINE') { push(e.message, 'error', 10000); return; }
    push(`${e.message} Choose the kitchen printer in the print window.`, 'warn', 8000);
    printSlipDialog(slip);
  } finally {
    busy.delete(key);
  }
}

/**
 * Send a bill to the bill printer. `receipt` is the bill if the page has it already, or a function that fetches it:
 * it is needed only for the print window, when no agent is running.
 */
export async function printBill(sessionId, receipt, { token, push, cur }) {
  const key = `b:${sessionId}`;
  if (busy.has(key)) return;
  busy.add(key);
  try {
    const out = await api(`/sessions/${sessionId}/print-bill`, { method: 'POST', token });
    report(out, `Bill #${out.billNo}`, push);
  } catch (e) {
    if (e.code !== 'PRINT_OFFLINE') { push(e.message, 'error', 10000); return; }
    const r = typeof receipt === 'function' ? await receipt() : receipt;
    if (!r) return;
    push(`${e.message} Opening the print window.`, 'warn', 8000);
    printReceiptHere(r, cur);
  } finally {
    busy.delete(key);
  }
}
