import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, rpc, fetchAll } from '../lib/api';
import { useQuery, refreshAll } from '../lib/useQuery';
import { date, rateShort, today, moneyIn, moneyBoth, sumByCur, isAedInvestor, aedRate } from '../lib/format';
import { downloadCsv } from '../lib/csv';
import type { Profile, Withdrawal, WithdrawalPart } from '../lib/types';
import { Drawer, ErrorNote, Field, Kpi, Loading, Modal, PageHead, useAction } from '../ui/kit';
import { DataTable, Col } from '../ui/DataTable';
import { Icon } from '../ui/Icon';
import { WdBadge, EditWithdrawal, DeleteWithdrawal } from '../investor/Withdraw';
import { AttachmentLinks } from '../ui/Attach';
import type { WithdrawalMethod } from '../lib/types';
import { SearchSelect } from '../ui/SearchSelect';
import { AmountWords } from '../ui/AmountWords';
import { DateInput } from '../ui/DateInput';
import { AedNote, CurChips, toInr, type AmtCur } from '../ui/CurAmount';
import { useSettings } from '../lib/auth';
import { PayChips, PayFields, PayView, emptyPay, payArgs, payErrors, payText, type PayDetails, type PayMethod } from '../ui/PayTo';

/* Withdrawals: requested by investors (or recorded here for them), taken from the highest monthly ROI first.
   Returns already use the lower amount from the request date. The Super Admin pays and marks them completed. */

type P = Pick<Profile, 'id' | 'code' | 'full_name' | 'phone' | 'introduced_by'>;
interface Row extends Withdrawal { who?: P; ib?: P; by?: P; invRank?: number | null; invPrincipal?: number }
type Tab = 'pending' | 'completed' | 'cancelled' | 'all';
/** A withdrawal's currency: its own, else the investor's. */
const wc = (w: Withdrawal): 'INR' | 'AED' => (w.currency === 'AED' || w.currency === 'INR' ? w.currency : isAedInvestor(w.investor_id) ? 'AED' : 'INR');

async function load() {
  const [wds, people, invs] = await Promise.all([
    fetchAll<Withdrawal>((a, b) => api.from('withdrawals').select('*').order('requested_on', { ascending: false }).order('requested_at', { ascending: false }).range(a, b)),
    fetchAll<P>((a, b) => api.from('profiles').select('id,code,full_name,phone,introduced_by').eq('role', 'investor').order('full_name').range(a, b)),
    fetchAll<{ investor_id: string; principal: number }>((a, b) => api.from('investments').select('investor_id,principal').in('status', ['active', 'matured', 'redemption_requested', 'redemption_processing']).range(a, b))
  ]);
  const pm = new Map(people.map(p => [p.id, p]));
  // each investor's total live principal, and their rank (1 = most invested), so withdrawals can be arranged rank-wise
  const principalBy = new Map<string, number>();
  invs.forEach(i => principalBy.set(i.investor_id, (principalBy.get(i.investor_id) || 0) + Number(i.principal || 0)));
  const rankBy = new Map<string, number>();
  [...principalBy.entries()].sort((a, b) => b[1] - a[1]).forEach(([id], idx) => rankBy.set(id, idx + 1));
  return { rows: wds.map<Row>(w => ({ ...w, who: pm.get(w.investor_id), ib: w.ib_id ? pm.get(w.ib_id) : undefined, by: w.requested_by && w.requested_by !== w.investor_id ? pm.get(w.requested_by) : undefined, invPrincipal: principalBy.get(w.investor_id) || 0, invRank: rankBy.get(w.investor_id) ?? null })), people };
}

export function Withdrawals() {
  const q = useQuery(load, []);
  const [tab, setTab] = useState<Tab>('pending');
  const [done, setDone] = useState<Row | null>(null);
  const [cancel, setCancel] = useState<Row | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const [del, setDel] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const all = q.data?.rows || [];
  const rows = all.filter(r => tab === 'all' || r.status === tab);
  const n = (k: Tab) => (k === 'all' ? all.length : all.filter(r => r.status === k).length);
  // INR and AED kept apart (AED investors' withdrawals in AED)
  const sum = (rs: Row[]) => { const [i, a] = sumByCur(rs, r => Number(r.amount), wc); return moneyBoth(i, a); };
  const cols: Col<Row>[] = useMemo(() => [
    { h: 'Request', m: true, v: r => r.code },
    { h: 'Investor', v: r => r.who?.full_name || '', r: r => r.who ? <><Link to={'/admin/investors/' + r.who.code}>{r.who.full_name}</Link><span className="sub">{r.who.code} · {r.who.phone}</span>{r.by && <span className="sub">requested by IB {r.by.full_name}</span>}</> : '—' },
    { h: 'Rank', n: true, v: r => Number(r.invPrincipal || 0), r: r => r.invRank ? <><b>#{r.invRank}</b><span className="sub">{moneyIn(r.invPrincipal || 0, wc(r))} invested</span></> : <span className="muted">—</span> },
    { h: 'Withdrawal date', v: r => r.requested_on, r: r => date(r.requested_on) },
    { h: 'Amount', n: true, v: r => Number(r.amount), r: r => <b>{moneyIn(r.amount, wc(r))}</b> },
    { h: 'Pay to', v: r => payText(r) + (r.ib ? ' ' + r.ib.full_name : ''), r: r => r.method === 'ib' ? <>Transfer to IB<span className="sub">to {r.ib?.full_name || 'IB'} · needs approval</span></> : <PayView r={r} amount={moneyIn(r.amount, wc(r))} /> },
    { h: 'Proof', v: r => (r.attachments || []).length, r: r => <AttachmentLinks items={r.attachments} /> },
    { h: 'Taken from (highest ROI first)', v: r => (r.allocations || []).map(p => p.code).join(' '), r: r => <>{(r.allocations || []).map((p: WithdrawalPart) => <div key={p.investment_id} className="sub" style={{ display: 'block' }}><span className="mono">{p.code}</span> · {rateShort(p.plan_rate ?? p.rate)} · {moneyIn(p.amount, wc(r))} → {moneyIn(p.after, wc(r))} left</div>)}</> },
    { h: 'Status', v: r => r.status, r: r => <><WdBadge s={r.status} />{r.status === 'completed' && <span className="sub">{date(r.completed_on)}{r.payment_ref ? ' · ' + r.payment_ref : ''}</span>}{r.status === 'cancelled' && <span className="sub">{r.cancelled_reason}</span>}</> },
    { h: '', r: r => <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {r.status === 'pending' && <><button className="btn sm primary" onClick={e => { e.stopPropagation(); setDone(r); }}>{r.method === 'ib' ? 'Approve transfer' : 'Mark fulfilled'}</button>
        <button className="btn sm" onClick={e => { e.stopPropagation(); setCancel(r); }}>Cancel</button></>}
      {r.status !== 'cancelled' && <button className="btn sm" onClick={e => { e.stopPropagation(); setEditing(r); }}>Edit</button>}
      <button className="btn sm danger" onClick={e => { e.stopPropagation(); setDel(r); }}>Delete</button>
    </span> }
  ], []);
  return (
    <>
      <PageHead crumbs={['Withdrawals']} title="Withdrawals" sub="Arranged by investor rank (most invested first). Taken from the highest monthly ROI first; investor requests draw only from unlocked principal (locked investments are frozen until maturity). Returns already use the lower amount from the request date. Pay the investor, then click Mark fulfilled."
        actions={<>
          <button className="btn" disabled={!rows.length} onClick={() => downloadCsv('withdrawals-' + tab, ['Request', 'Investor ID', 'Investor', 'Phone', 'Applied on', 'Currency', 'Amount', 'Pay to', 'Taken from', 'Status', 'Paid on', 'Reference'],
            rows.map(r => { const k = wc(r) === 'AED' ? aedRate() : 1; return [r.code, r.who?.code, r.who?.full_name, r.who?.phone, r.requested_on, wc(r), (Number(r.amount) / k).toFixed(2), payText(r) + (r.ib ? ' ' + r.ib.full_name : ''), (r.allocations || []).map(p => `${p.code} ${(Number(p.amount) / k).toFixed(2)}`).join('; '), r.status, r.completed_on, r.payment_ref]; }))}><Icon name="download" />Export to Excel</button>
          <button className="btn accent" onClick={() => setAdding(true)}><Icon name="plus" />Record withdrawals</button>
        </>} />
      {q.error ? <ErrorNote msg={q.error} retry={q.reload} /> : !q.data ? <Loading /> : (
        <>
          <div className="kpis k4">
            <Kpi label="Payment processed" value={(sum(all.filter(r => r.status === 'pending')))} sub={`${n('pending')} to pay`} subCls={n('pending') ? 'warn' : ''} />
            <Kpi label="Payment fulfilled" cls="pos" value={(sum(all.filter(r => r.status === 'completed')))} sub={`${n('completed')} fulfilled`} />
            <Kpi label="To bank / UPI" value={(sum(all.filter(r => r.status !== 'cancelled' && (r.method === 'bank' || r.method === 'upi'))))} sub={'cash ' + (sum(all.filter(r => r.status !== 'cancelled' && r.method === 'cash')))} />
            <Kpi label="To MT5 / to IB" value={(sum(all.filter(r => r.status !== 'cancelled' && (r.method === 'mt5' || r.method === 'ib'))))} sub={`${all.filter(r => r.status === 'pending' && r.method === 'ib').length} IB transfer${all.filter(r => r.status === 'pending' && r.method === 'ib').length === 1 ? '' : 's'} to approve`} />
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <div className="card"><div className="tabs" style={{ padding: '0 12px' }} role="tablist">
              {([['pending', 'Payment processed'], ['completed', 'Payment fulfilled'], ['cancelled', 'Cancelled'], ['all', 'All']] as [Tab, string][]).map(([k, l]) =>
                <button key={k} role="tab" aria-selected={tab === k} className={'tab ' + (tab === k ? 'on' : '')} onClick={() => setTab(k)}>{l}<span className="c">{n(k)}</span></button>)}
            </div></div>
            <DataTable key={tab} rows={rows} cols={cols} rowKey={r => r.id} searchPh="Search request, investor, phone" text={r => `${r.who?.code || ''} ${r.who?.phone || ''}`} sort={2} dir={-1} per={20}
              emptyTitle="No withdrawals here" empty="Requests from investors show here as Payment processed." />
          </div>
        </>
      )}
      {done && <CompleteDialog w={done} onClose={() => setDone(null)} />}
      {cancel && <CancelDialog w={cancel} onClose={() => setCancel(null)} />}
      {editing && <EditWithdrawal w={editing} who={editing.who?.full_name || ''} hasIb={!!editing.who?.introduced_by} admin onClose={() => setEditing(null)} />}
      {del && <DeleteWithdrawal w={del} who={del.who?.full_name || ''} onClose={() => setDel(null)} />}
      {adding && q.data && <RecordDialog people={q.data.people} onClose={() => setAdding(false)} />}
    </>
  );
}

function CompleteDialog({ w, onClose }: { w: Row; onClose: () => void }) {
  const act = useAction();
  const [on, setOn] = useState(today());
  const [method, setMethod] = useState<WithdrawalMethod>(w.method);
  const [mt5, setMt5] = useState(w.mt5_account || '');
  const [ref, setRef] = useState('');
  const go = async () => {
    const r = await act.run(() => rpc('admin_complete_withdrawal', { p_id: w.id, p_paid_on: on, p_method: method, p_mt5: mt5.trim(), p_ref: ref.trim() }), [method === 'ib' ? 'Transfer approved' : 'Payment fulfilled', `${w.code} · ${moneyIn(w.amount, wc(w))} · the investor now sees Payment fulfilled`]);
    if (r !== undefined) { refreshAll(); onClose(); }
  };
  return (
    <Modal title={w.method === 'ib' ? `Approve transfer ${w.code} to ${w.ib?.full_name || 'the IB'}?` : `Mark ${w.code} as payment fulfilled?`}
      sub={w.method === 'ib' ? `${moneyIn(w.amount, wc(w))} from ${w.who?.full_name || 'the investor'} is transferred to their IB ${w.ib?.full_name || ''}. Both are notified.` : `Only after ${w.who?.full_name || 'the investor'} has received ${moneyIn(w.amount, wc(w))}.`} onClose={onClose}
      foot={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go} disabled={act.busy}>{method === 'ib' ? 'Approve transfer' : 'Mark fulfilled'}</button></>}>
      <div className="form">
        {(w.attachments || []).length > 0 && <Field label="Attached by the investor"><AttachmentLinks items={w.attachments} /></Field>}
        {w.note && <p className="hint">Note: {w.note}</p>}
        {w.method !== 'ib' && <Field label="Requested to"><div><PayView r={w} amount={moneyIn(w.amount, wc(w))} /></div></Field>}
        <Field label="Paid by"><div className="chips">
          {(w.method === 'ib' ? [['ib', 'Transfer to IB']] : [['bank', 'Bank'], ['upi', 'UPI'], ['cash', 'Cash'], ['mt5', 'MT5']]).map(([k, l]) =>
            <button key={k} type="button" className={'chip ' + (method === k ? 'on' : '')} onClick={() => setMethod(k as WithdrawalMethod)}>{l}</button>)}
        </div></Field>
        {method === 'mt5' && <Field label="MT5 account"><input className="input mono" value={mt5} onChange={e => setMt5(e.target.value)} /></Field>}
        <div className="f-row">
          <Field label={method === 'ib' ? 'Approved on' : 'Paid on'}><DateInput className="input" value={on} onChange={e => setOn(e.target.value)} /></Field>
          <Field label={method === 'cash' ? 'Receipt number' : method === 'upi' ? 'UPI transaction reference' : method === 'ib' ? 'Reference (optional)' : method === 'mt5' ? 'MT5 deposit / ticket reference' : 'Bank / UTR reference'}><input className="input mono" value={ref} onChange={e => setRef(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

function CancelDialog({ w, onClose }: { w: Row; onClose: () => void }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const go = async () => {
    const r = await act.run(() => rpc('admin_cancel_withdrawal', { p_id: w.id, p_reason: reason.trim() }), ['Withdrawal cancelled', 'The amount is back in the investments it was taken from.']);
    if (r !== undefined) { refreshAll(); onClose(); }
  };
  return (
    <Modal title={`Cancel ${w.code}?`} sub="The amount goes back into the investments it was taken from, as if it had not been requested." onClose={onClose}
      foot={<><button className="btn ghost" onClick={onClose}>Back</button><button className="btn danger" onClick={go} disabled={act.busy || !reason.trim()}>Cancel withdrawal</button></>}>
      <Field label="Reason (shown to the investor) *"><input className="input" value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Investor changed their mind" /></Field>
    </Modal>
  );
}

interface WdRow { amount: string; on: string; method: WithdrawalMethod; pay: PayDetails; paid: boolean; paidOn: string; ref: string; parts: WithdrawalPart[] }
const newRow = (prev?: WdRow): WdRow => ({ amount: '', on: today(), method: prev?.method || 'bank', pay: prev?.pay || emptyPay(), paid: prev ? prev.paid : true, paidOn: '', ref: '', parts: [] });

/** Record withdrawals made offline or in the past: one investor, as many withdrawals as needed (+), each with its date,
 *  amount, how it was paid and whether it is already paid. All are saved together, in date order (first in, first out). */
function RecordDialog({ people, onClose }: { people: P[]; onClose: () => void }) {
  const act = useAction();
  const [who, setWho] = useState('');
  const [rows, setRows] = useState<WdRow[]>([newRow()]);
  const [tried, setTried] = useState(false);
  // amounts can be typed in AED: converted at the AED rate and saved in INR
  const aedRate = Number(useSettings()?.inr_per_aed || 0);
  const [amtCur, setAmtCur] = useState<AmtCur>('INR');
  const inr = (t: string) => toInr(t, amtCur, aedRate);
  const wmoney = (v: number) => moneyIn(v, amtCur);
  const hasIb = !!people.find(p => p.id === who)?.introduced_by;
  const t = today();
  const set = (k: number, patch: Partial<WdRow>) => setRows(rs => rs.map((r, j) => (j === k ? { ...r, ...patch } : r)));
  const look = async (k: number, id: string, r: WdRow) => {
    const a = inr(r.amount);
    const parts = id && a > 0 && r.on ? await rpc<WithdrawalPart[]>('withdrawal_preview', { p_investor: id, p_amount: a, p_date: r.on }).catch(() => []) : [];
    set(k, { parts });
  };
  const upd = (k: number, patch: Partial<WdRow>) => { const r = { ...rows[k], ...patch }; set(k, patch); look(k, who, r); };
  const errsOf = (r: WdRow) => ({
    amount: !(inr(r.amount) > 0) || !/^\d+(\.\d{1,2})?$/.test(r.amount.trim()) ? 'Enter the amount.' : null,
    on: r.on && r.on > t ? 'Today or an earlier date.' : null,
    mt5: Object.values(payErrors(r.method, r.pay, false))[0] || null,
    paidOn: r.paid && r.paidOn && (r.paidOn < r.on || r.paidOn > t) ? 'On or after the withdrawal date, and not after today.' : null
  });
  const errs = rows.map(errsOf);
  const bad = !who || errs.some(x => Object.values(x).some(Boolean));
  const total = rows.reduce((x, r) => x + (inr(r.amount) || 0), 0);
  const go = async () => {
    setTried(true); if (bad) return;
    const r = await act.run(() => rpc('admin_record_withdrawals', {
      p_investor: who,
      p_items: rows.map(x => ({ p_amount: inr(x.amount), p_currency: amtCur, p_date: x.on || t, p_method: x.method, ...payArgs(x.method, x.pay), p_paid: x.paid, p_paid_on: x.paid ? (x.paidOn || x.on) : '', p_ref: x.ref.trim(), p_note: 'Recorded by Super Admin' }))
    }), [rows.length === 1 ? 'Withdrawal recorded' : `${rows.length} withdrawals recorded`, `${wmoney(total)} in total · applied in date order; returns recalculated from the earliest date.`]);
    if (r !== undefined) { refreshAll(); onClose(); }
  };
  return (
    <Drawer title="Record withdrawals" sub="For withdrawals already made (any past date) or made offline. Each is taken from the highest monthly ROI available on its date, oldest withdrawal first." onClose={onClose}
      foot={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go} disabled={act.busy}>{act.busy ? 'Saving…' : rows.length === 1 ? 'Record withdrawal' : `Record ${rows.length} withdrawals`}</button></>}>
      <div className="form">
        <Field label="Investor *" err={tried && !who ? 'Choose the investor.' : null}><SearchSelect value={who} onChange={v => { setWho(v); rows.forEach((r, k) => look(k, v, r)); }} bad={tried && !who}
          options={people.map(p => ({ value: p.id, label: p.full_name + ' · ' + p.code, sub: p.phone || undefined }))} /></Field>
        <Field label="Type the amounts in"><CurChips cur={amtCur} onChange={c => { setAmtCur(c); setRows(rs => rs.map(r => ({ ...r, amount: '', parts: [] }))); }} rate={aedRate} /></Field>
        {rows.map((r, k) => {
          const e = (f: keyof ReturnType<typeof errsOf>) => (tried ? errs[k][f] : null);
          return (
            <div className="sec" key={k}>
              <h4 style={{ display: 'flex', alignItems: 'center' }}>Withdrawal {k + 1}
                {rows.length > 1 && <button type="button" className="btn sm ghost" style={{ marginLeft: 'auto' }} onClick={() => setRows(rows.filter((_, j) => j !== k))}>✕ Remove</button>}</h4>
              <div className="f-row">
                <Field label="Withdrawal date" err={e('on')} hint="Empty = today."><DateInput className="input" max={t} value={r.on} onChange={ev => upd(k, { on: ev.target.value })} /></Field>
                <Field label={`Amount (${amtCur}) *`} err={e('amount')}><input className={'input num ' + (e('amount') ? 'bad' : '')} inputMode="decimal" value={r.amount} onChange={ev => upd(k, { amount: ev.target.value })} placeholder="e.g. 50000" />{amtCur === 'INR' && <AmountWords v={r.amount} />}<AedNote text={r.amount} cur={amtCur} rate={aedRate} /></Field>
              </div>
              <Field label="How it was paid">
                <PayChips ways={[['bank', 'Bank'], ['upi', 'UPI'], ['cash', 'Cash'], ['mt5', 'MT5'], ...(hasIb ? [['ib', 'Transfer to IB'] as [PayMethod, string]] : [])]} value={r.method} onChange={m => set(k, { method: m })} />
                <p className="hint">Details are optional here.</p>
              </Field>
              <PayFields method={r.method} d={r.pay} onChange={pay => set(k, { pay })} tried={tried} required={false} amount={inr(r.amount) > 0 ? wmoney(inr(r.amount)) : undefined} />
              <Field label="Status">
                <div className="chips">
                  <button type="button" className={'chip ' + (r.paid ? 'on' : '')} onClick={() => set(k, { paid: true })}>Payment fulfilled (already paid)</button>
                  <button type="button" className={'chip ' + (!r.paid ? 'on' : '')} onClick={() => set(k, { paid: false })}>Payment processed (not paid yet)</button>
                </div>
              </Field>
              {r.paid && (
                <div className="f-row">
                  <Field label="Paid on" err={e('paidOn')} hint="Leave empty if paid on the withdrawal date."><DateInput className="input" min={r.on || undefined} max={t} value={r.paidOn} onChange={ev => set(k, { paidOn: ev.target.value })} /></Field>
                  <Field label="Payment reference" hint="UTR, receipt no. (optional)."><input className="input mono" value={r.ref} onChange={ev => set(k, { ref: ev.target.value })} /></Field>
                </div>
              )}
              {r.parts.length > 0 && <p className="hint">Taken from {r.parts.map(p => `${p.code} (${rateShort(p.plan_rate ?? p.rate)}): ${wmoney(p.amount)}`).join(', ')}{rows.length > 1 ? ' (before the other withdrawals here are applied)' : ''}.</p>}
            </div>
          );
        })}
        <button type="button" className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setRows([...rows, newRow(rows[rows.length - 1])])}><Icon name="plus" />Add another withdrawal</button>
        {rows.length > 1 && <p className="hint">Total: <b>{wmoney(total)}</b> in {rows.length} withdrawals. They are applied oldest date first, whatever order you enter them in.</p>}
      </div>
    </Drawer>
  );
}
