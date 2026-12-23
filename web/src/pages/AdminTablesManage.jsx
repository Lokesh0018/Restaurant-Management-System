// Admin → Tables: add, edit and remove tables (the "Manage tables" button and its dialog).
// Kept out of Admin.jsx so the Tables tab can keep changing underneath it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../icons.jsx';
import './admin-tables-manage.css';

const MAX_SEATS = 40;
const nextFreeNo = (tables) => {
  const used = new Set(tables.map((t) => t.table_no));
  for (let n = 1; n <= 999; n += 1) if (!used.has(n)) return n;
  return '';
};
const clampSeats = (n) => Math.min(MAX_SEATS, Math.max(1, Number(n) || 1));

export function ManageTablesButton({ data, call, setAsk }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-primary adm-tm-open" onClick={() => setOpen(true)}>
        <Icon name="sliders" size={18} />Manage tables
      </button>
      {open && <ManageTablesDialog data={data} call={call} setAsk={setAsk} onClose={() => setOpen(false)} />}
    </>
  );
}

function Seats({ value, onChange, label }) {
  return (
    <span className="adm-tm-seats" role="group" aria-label={label}>
      <button type="button" aria-label="One seat fewer" disabled={value <= 1} onClick={() => onChange(clampSeats(value - 1))}><Icon name="minus" size={16} /></button>
      <input type="number" inputMode="numeric" min="1" max={MAX_SEATS} value={value} aria-label={label}
        onChange={(e) => onChange(e.target.value === '' ? '' : clampSeats(e.target.value))} onBlur={(e) => onChange(clampSeats(e.target.value))} />
      <button type="button" aria-label="One seat more" disabled={value >= MAX_SEATS} onClick={() => onChange(clampSeats(value + 1))}><Icon name="plus" size={16} /></button>
    </span>
  );
}

function ManageTablesDialog({ data, call, setAsk, onClose }) {
  const tables = data.tables;
  const [drafts, setDrafts] = useState({}); // table_no -> { tableNo, seats } while being edited
  const [busy, setBusy] = useState(null);
  const [newNo, setNewNo] = useState(() => nextFreeNo(tables));
  const [newSeats, setNewSeats] = useState(4);
  const addRef = useRef(null);
  const seats = useMemo(() => tables.reduce((n, t) => n + (Number(t.seats) || 0), 0), [tables]);

  useEffect(() => { addRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal.confirm')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const taken = (n) => tables.some((t) => t.table_no === Number(n));
  const newClash = newNo !== '' && taken(newNo);

  async function add(e) {
    e.preventDefault();
    if (newNo === '' || newClash) return;
    setBusy('new');
    const ok = await call('/admin/tables', { tableNo: Number(newNo), seats: clampSeats(newSeats) }, `Table ${newNo} added. Print its QR code from QR codes.`);
    setBusy(null);
    if (ok) { setNewNo(nextFreeNo([...tables, { table_no: Number(newNo) }])); setNewSeats(4); addRef.current?.focus(); }
  }
  async function save(t) {
    const d = drafts[t.table_no];
    const renumber = Number(d.tableNo) !== t.table_no;
    setBusy(t.table_no);
    const ok = await call(`/admin/tables/${t.table_no}`, { tableNo: Number(d.tableNo), seats: clampSeats(d.seats) },
      renumber ? `Table ${t.table_no} is now Table ${d.tableNo}. Print its new QR code.` : `Table ${t.table_no} updated`, 'PATCH');
    setBusy(null);
    if (ok) setDrafts(({ [t.table_no]: _, ...rest }) => rest);
  }
  function remove(t) {
    setAsk({
      icon: 'trash',
      title: `Remove Table ${t.table_no}?`,
      text: 'Guests can no longer order from its QR code. Its past orders and bills are kept, and you can add the table back later with the same number.',
      keepLabel: 'No, keep it',
      confirmLabel: 'Yes, remove table',
      onConfirm: () => call(`/admin/tables/${t.table_no}`, undefined, `Table ${t.table_no} removed`, 'DELETE'),
    });
  }
  const edit = (t, patch) => setDrafts((d) => ({ ...d, [t.table_no]: { tableNo: t.table_no, seats: t.seats, ...d[t.table_no], ...patch } }));

  return (
    <div className="modal-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal adm-modal wide adm-tm" role="dialog" aria-modal="true" aria-labelledby="adm-tm-title">
        <div className="adm-modal-head">
          <div>
            <h2 id="adm-tm-title">Manage tables</h2>
            <p className="adm-tm-sum">{tables.length} {tables.length === 1 ? 'table' : 'tables'} · {seats} seats</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" size={20} /></button>
        </div>

        <form className="adm-tm-add" onSubmit={add}>
          <span className="adm-tm-add-ico" aria-hidden="true"><Icon name="plus" size={20} /></span>
          <label className="adm-tm-field">Table number
            <input ref={addRef} type="number" inputMode="numeric" min="1" max="999" value={newNo} required
              aria-invalid={newClash || undefined} aria-describedby={newClash ? 'adm-tm-clash' : undefined}
              onChange={(e) => setNewNo(e.target.value === '' ? '' : Math.trunc(Number(e.target.value)))} />
          </label>
          <span className="adm-tm-field">Seats<Seats value={newSeats} onChange={setNewSeats} label="Seats for the new table" /></span>
          <button className="btn btn-primary" disabled={busy === 'new' || newNo === '' || newClash}>{busy === 'new' ? 'Adding…' : 'Add table'}</button>
          {newClash && <p id="adm-tm-clash" className="adm-tm-err" role="alert">Table {newNo} already exists.</p>}
        </form>

        <ul className="adm-tm-list" aria-label="Tables">
          {tables.map((t) => {
            const d = drafts[t.table_no];
            const no = d ? d.tableNo : t.table_no;
            const st = d ? d.seats : t.seats;
            const inUse = !!t.session;
            const clash = d && Number(no) !== t.table_no && taken(no);
            const dirty = d && (Number(no) !== t.table_no || clampSeats(st) !== t.seats);
            return (
              <li key={t.table_no} className={`adm-tm-row${inUse ? ' in-use' : ''}${dirty ? ' dirty' : ''}`}>
                <label className="adm-tm-no">
                  <span className="sr-only">Number for table {t.table_no}</span>
                  <span aria-hidden="true">T</span>
                  <input type="number" inputMode="numeric" min="1" max="999" value={no} disabled={inUse}
                    title={inUse ? 'Guests are at this table: change its number once they have left' : undefined}
                    aria-invalid={clash || undefined}
                    onChange={(e) => edit(t, { tableNo: e.target.value === '' ? '' : Math.trunc(Number(e.target.value)) })} />
                </label>
                <Seats value={st} onChange={(v) => edit(t, { seats: v })} label={`Seats at table ${t.table_no}`} />
                <span className={`adm-tm-state${inUse ? ' on' : ''}`}><i />{inUse ? 'Guests seated' : 'Free'}</span>
                <span className="adm-tm-acts">
                  {dirty ? (
                    <>
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => setDrafts(({ [t.table_no]: _, ...rest }) => rest)}>Undo</button>
                      <button type="button" className="btn btn-sm btn-primary" disabled={busy === t.table_no || clash || no === ''} onClick={() => save(t)}>
                        {busy === t.table_no ? 'Saving…' : 'Save'}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="icon-btn adm-tm-del" aria-label={`Remove table ${t.table_no}`} disabled={inUse}
                      title={inUse ? 'Guests are at this table: close their visit first' : `Remove table ${t.table_no}`} onClick={() => remove(t)}>
                      <Icon name="trash" size={18} />
                    </button>
                  )}
                </span>
                {clash && <p className="adm-tm-err" role="alert">Table {no} already exists.</p>}
                {dirty && !clash && Number(no) !== t.table_no && <p className="adm-tm-note">Its QR code changes: print the new one from QR codes.</p>}
              </li>
            );
          })}
          {!tables.length && <li className="adm-tm-empty">No tables yet. Add the first one above.</li>}
        </ul>
      </div>
    </div>
  );
}
