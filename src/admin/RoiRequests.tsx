import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, rpc, fetchAll } from '../lib/api';
import { useQuery, refreshAll } from '../lib/useQuery';
import { date, rateShort, today, moneyIn, moneyBoth, isAedInvestor, aedRate } from '../lib/format';
import { downloadCsv } from '../lib/csv';
import { ErrorNote, Field, Kpi, Loading, Modal, PageHead, useAction, Empty } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { DateInput } from '../ui/DateInput';
import { KindTag, RoiBadge, monthText, type RoiRequest } from '../investor/RequestRoi';
import { PayView, payText } from '../ui/PayTo';

/* ROI requests from investors (any day, for months that have ended) and from IBs for anyone under them.
   Pay a request with "Mark fulfilled": its returns become paid, highest ROI % first. ROI not requested stays pending. */

type P = { id: string; code: string; full_name: string; phone: string | null };
type Tab = 'pending' | 'completed' | 'cancelled' | 'all';

/** A request's currency: an IB bonus request has its own (from INR or from AED investors), a ROI request the investor's. */
const curOf = (r: RoiRequest) => (r.currency || (isAedInvestor(r.investor_id) ? 'AED' : 'INR')) as 'INR' | 'AED';
const rm = (v: number | string, r: RoiRequest) => moneyIn(v, curOf(r));

export function RoiRequests() {
  const q = useQuery(async () => {
    const [reqs, people] = await Promise.all([
      fetchAll<RoiRequest>((a, b) => api.from('roi_requests').select('*').order('requested_at', { ascending: false }).range(a, b)),
      fetchAll<P>((a, b) => api.from('profiles').select('id,code,full_name,phone').range(a, b))
    ]);
    return { reqs, pm: new Map(people.map(p => [p.id, p])) };
  }, []);
  const [tab, setTab] = useState<Tab>('pending');
  const [pay, setPay] = useState<RoiRequest | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<RoiRequest[] | null>(null);
  const act = useAction();
  const head = <PageHead crumbs={['ROI requests']} title="ROI & IB bonus requests" sub="Investors request a month’s ROI any day after it ends (in November → October; missed months can be requested together). IBs can request for anyone under them, and their own IB bonus. ROI and bonus that are not requested stay pending." />;
  if (q.error) return <>{head}<ErrorNote msg={q.error} retry={q.reload} /></>;
  if (!q.data) return <>{head}<Loading /></>;
  const { reqs, pm } = q.data;
  const rows = reqs.filter(r => tab === 'all' || r.status === tab);
  // Selection: requests still to pay (to mark fulfilled), or on the "Payment fulfilled" tab, fulfilled ones (to move back)
  const selStatus = tab === 'completed' ? 'completed' : 'pending';
  const selectable = rows.filter(r => r.status === selStatus);
  const chosen = selectable.filter(r => sel.has(r.id));
  const allOn = selectable.length > 0 && chosen.length === selectable.length;
  const toggle = (id: string) => setSel(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSel(allOn ? new Set() : new Set(selectable.map(r => r.id)));
  const chosenSum = (() => { const t = (c: string) => chosen.filter(r => curOf(r) === c).reduce((x, r) => x + Number(r.amount), 0); return moneyBoth(t('INR'), t('AED')); })();
  // INR and AED kept apart (AED investors' requests in AED)
  const sum = (s: string) => { const rs = reqs.filter(r => r.status === s), t = (c: string) => rs.filter(r => curOf(r) === c).reduce((x, r) => x + Number(r.amount), 0); return moneyBoth(t('INR'), t('AED')); };
  const reopen = async (list: RoiRequest[]) => {
    if (!list.length || !window.confirm(`Move ${list.length === 1 ? list[0].code : list.length + ' requests'} back to "Payment processed"? The ROI / bonus becomes unpaid again.`)) return;
    let done = 0;
    await act.run(async () => { for (const r of list) { await rpc('admin_reopen_roi_request', { p_id: r.id }); done++; } return done; },
      ['Moved back to payment processed', `${list.length} request${list.length === 1 ? '' : 's'} · to pay again`]);
    if (done > 0) { setSel(new Set()); refreshAll(); q.reload(); }
  };
  const cancel = async (r: RoiRequest) => { const x = await act.run(() => rpc('cancel_roi_request', { p_id: r.id, p_reason: 'Cancelled by the company' }), ['Request cancelled', r.code + ' · its ROI is pending again']); if (x !== undefined) { refreshAll(); q.reload(); } };
  return (
    <>
      <PageHead crumbs={['ROI requests']} title="ROI & IB bonus requests" sub="Investors request a month’s ROI any day after it ends (in November → October; missed months can be requested together). IBs can request for anyone under them, and their own IB bonus. ROI and bonus that are not requested stay pending."
        actions={<button className="btn" onClick={() => downloadCsv('roi-requests', ['Request', 'Type', 'Investor ID', 'Investor', 'Phone', 'Requested by', 'Requested on', 'Months', 'Currency', 'Amount', 'Pay to', 'Status', 'Paid on', 'Reference'],
          rows.map(r => [r.code, r.kind === 'bonus' ? 'IB bonus' : 'ROI', pm.get(r.investor_id)?.code, pm.get(r.investor_id)?.full_name, pm.get(r.investor_id)?.phone, r.requested_by !== r.investor_id ? pm.get(r.requested_by)?.full_name : 'Self', r.requested_on, r.months.map(monthText).join(', '), curOf(r), (Number(r.amount) / (curOf(r) === 'AED' ? aedRate() : 1)).toFixed(2), payText(r), r.status, r.completed_on, r.payment_ref]))}><Icon name="download" />Export to Excel</button>} />
      <div className="kpis">
        <Kpi label="Payment processed" value={sum('pending')} sub={`${reqs.filter(r => r.status === 'pending').length} to pay`} subCls={reqs.some(r => r.status === 'pending') ? 'warn' : ''} />
        <Kpi label="Payment fulfilled" cls="pos" value={sum('completed')} sub={`${reqs.filter(r => r.status === 'completed').length} paid`} />
      </div>
      <div className="card">
        <div className="card-b"><div className="chips">
          {([['pending', 'Payment processed'], ['completed', 'Payment fulfilled'], ['cancelled', 'Cancelled'], ['all', 'All']] as [Tab, string][]).map(([k, l]) => <button key={k} type="button" className={'chip ' + (tab === k ? 'on' : '')} onClick={() => { setTab(k); setSel(new Set()); }}>{l}</button>)}
        </div>
          {selectable.length > 0 && <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12 }}>
            <label className="check"><input type="checkbox" checked={allOn} onChange={toggleAll} /> Select all</label>
            <span className="muted" style={{ fontSize: 13 }}>{chosen.length ? `${chosen.length} selected · ${chosenSum}` : 'None selected'}</span>
            {selStatus === 'pending'
              ? <button className="btn primary sm" disabled={!chosen.length} onClick={() => setBulk(chosen)}>Mark fulfilled{chosen.length ? ` (${chosen.length})` : ''}</button>
              : <button className="btn sm" disabled={!chosen.length || act.busy} onClick={() => reopen(chosen)}>Move to payment processed{chosen.length ? ` (${chosen.length})` : ''}</button>}
          </div>}
        </div>
        {!rows.length ? <div className="card-b"><Empty title="No requests here">ROI requests from investors and IBs appear here.</Empty></div> : (
          <div className="tbl"><table>
            <thead><tr><th style={{ width: 32 }}>{selectable.length > 0 && <input type="checkbox" aria-label="Select all" checked={allOn} onChange={toggleAll} />}</th><th>Request</th><th>Investor</th><th>Requested by</th><th>Months</th><th className="n">Amount</th><th>Pay to</th><th>Status</th><th /></tr></thead>
            <tbody>{rows.flatMap(r => {
              const who = pm.get(r.investor_id), by = r.requested_by !== r.investor_id ? pm.get(r.requested_by) : null;
              const main = (
                <tr key={r.id} className="click" onClick={() => setOpen(open === r.id ? null : r.id)}>
                  <td onClick={e => e.stopPropagation()}>{r.status === selStatus && <input type="checkbox" aria-label={'Select ' + r.code} checked={sel.has(r.id)} onChange={() => toggle(r.id)} />}</td>
                  <td className="mono">{r.code} <KindTag r={r} /><span className="sub">{date(r.requested_on)}</span></td>
                  <td>{who ? <Link to={'/admin/investors/' + who.code} onClick={e => e.stopPropagation()}><b>{who.full_name}</b></Link> : '—'}<span className="sub">{who?.code}{who?.phone ? ' · ' + who.phone : ''}</span></td>
                  <td>{by ? <>{by.full_name}<span className="sub">IB</span></> : 'Self'}</td>
                  <td>{r.months.map(monthText).join(', ')}</td>
                  <td className="n"><b>{rm(r.amount, r)}</b></td>
                  <td><PayView r={r} amount={rm(r.amount, r)} /></td>
                  <td><RoiBadge s={r.status} />{r.status === 'completed' && <span className="sub">{date(r.completed_on)}{r.payment_ref ? ' · ' + r.payment_ref : ''}</span>}</td>
                  <td onClick={e => e.stopPropagation()}>{r.status === 'pending' && <span style={{ display: 'flex', gap: 6 }}>
                    <button className="btn sm primary" onClick={() => setPay(r)}>Mark fulfilled</button>
                    <button className="btn sm" disabled={act.busy} onClick={() => cancel(r)}>Cancel</button></span>}
                    {r.status === 'completed' && <button className="btn sm" disabled={act.busy} onClick={() => reopen([r])}>Undo fulfilled</button>}</td>
                </tr>
              );
              if (open !== r.id) return [main];
              return [main, <tr key={r.id + ':d'}><td colSpan={9}><div className="hint" style={{ marginBottom: 4 }}>{r.kind === 'bonus' ? 'IB bonus from:' : 'Released highest ROI first:'}</div>
                {(r.items || []).map((it, k) => <div key={k} className="sub" style={{ display: 'block' }}>{it.investor ? it.investor + ' · ' : ''}<span className="mono">{it.code}</span> · {rateShort(it.rate)} · {it.month ? monthText(it.month) : ''} · {rm(it.amount, r)}</div>)}</td></tr>];
            })}</tbody>
          </table></div>
        )}
      </div>
      {pay && <PayDialog r={pay} who={pm.get(pay.investor_id)?.full_name || ''} onClose={() => { setPay(null); q.reload(); }} />}
      {bulk && <BulkPayDialog list={bulk} onClose={() => { setBulk(null); setSel(new Set()); q.reload(); }} />}
    </>
  );
}

/** Mark several selected requests fulfilled at once, with one paid-on date and reference. */
function BulkPayDialog({ list, onClose }: { list: RoiRequest[]; onClose: () => void }) {
  const act = useAction();
  const [on, setOn] = useState(today());
  const [ref, setRef] = useState('');
  const total = (() => { const t = (c: string) => list.filter(r => curOf(r) === c).reduce((x, r) => x + Number(r.amount), 0); return moneyBoth(t('INR'), t('AED')); })();
  const go = async () => {
    let done = 0;
    const x = await act.run(async () => {
      for (const r of list) { await rpc('admin_complete_roi_request', { p_id: r.id, p_paid_on: on || today(), p_ref: ref.trim() }); done++; }
      return done;
    }, ['Payment fulfilled', `${list.length} request${list.length === 1 ? '' : 's'} · ${total} · investors now see them as paid`]);
    if (x !== undefined || done > 0) { refreshAll(); onClose(); }
  };
  return (
    <Modal title={`Mark ${list.length} request${list.length === 1 ? '' : 's'} as payment fulfilled?`} sub={`Total ${total}. Each is released highest ROI first.`} onClose={onClose}
      foot={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go} disabled={act.busy}>{act.busy ? 'Saving…' : `Mark fulfilled (${list.length})`}</button></>}>
      <div className="form">
        <div className="f-row">
          <Field label="Paid on"><DateInput className="input" max={today()} value={on} onChange={e => setOn(e.target.value)} /></Field>
          <Field label="Payment reference" hint="UTR, receipt no. (optional). Saved on every selected request."><input className="input mono" value={ref} onChange={e => setRef(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}

function PayDialog({ r, who, onClose }: { r: RoiRequest; who: string; onClose: () => void }) {
  const act = useAction();
  const [on, setOn] = useState(today());
  const [ref, setRef] = useState('');
  const go = async () => {
    const x = await act.run(() => rpc('admin_complete_roi_request', { p_id: r.id, p_paid_on: on || today(), p_ref: ref.trim() }), ['Payment fulfilled', `${r.code} · ${rm(r.amount, r)} · the investor now sees it as paid`]);
    if (x !== undefined) { refreshAll(); onClose(); }
  };
  return (
    <Modal title={`Mark ${r.code} as payment fulfilled?`} sub={`${who} · ${r.months.map(monthText).join(', ')} · ${rm(r.amount, r)}. Released highest ROI first.`} onClose={onClose}
      foot={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go} disabled={act.busy}>{act.busy ? 'Saving…' : 'Mark fulfilled'}</button></>}>
      <div className="form">
        <Field label="Pay to"><div><PayView r={r} amount={rm(r.amount, r)} /></div></Field>
        <div className="f-row">
          <Field label="Paid on"><DateInput className="input" max={today()} value={on} onChange={e => setOn(e.target.value)} /></Field>
          <Field label="Payment reference" hint="UTR, receipt no. (optional)."><input className="input mono" value={ref} onChange={e => setRef(e.target.value)} /></Field>
        </div>
      </div>
    </Modal>
  );
}
