import { useState } from 'react';
import { api, rpc, fetchAll } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useQuery, refreshAll } from '../lib/useQuery';
import { date, MONTHS, rateShort, moneyOf, moneyIn, moneyBoth, isAedInvestor } from '../lib/format';
import { Badge, Empty, ErrorNote, Field, Loading, PageHead, useAction } from '../ui/kit';
import { PayChips, PayFields, PayView, emptyPay, payArgs, payErrors, payFrom, type PayDetails, type PayMethod } from '../ui/PayTo';
import type { BankDetails } from '../lib/types';

/* Request ROI: on any day the investor asks for the ROI of the months that have ended (in November → October),
   together with any earlier month they did not ask for. ROI is paid only after it is requested. An IB can ask for anyone under them, with or without a login.
   An IB also requests their total IB bonus of a month (from everyone under them) the same way.
   They choose how it is paid: Bank (name, account no., IFSC, branch), UPI (ID or phone), Cash or MT5 (MT5 ID). */

interface Item { payout_id: string | null; bonus_id?: string; investment_id?: string; investor_id?: string; currency?: 'INR' | 'AED'; code: string; investor?: string; rate: number; amount: number; month?: string }
interface MonthOpt { month: string; amount: number; amount_inr?: number; amount_aed?: number; items: Item[] }
interface Person { id: string; code: string; name: string; self: boolean; months: MonthOpt[]; kind?: 'bonus' }
interface Options { people: Person[]; bonus?: { id: string; code: string; name: string; months: MonthOpt[] } | null }
export interface RoiRequest { id: string; code: string; kind?: 'roi' | 'bonus'; currency?: 'INR' | 'AED'; investor_id: string; requested_by: string; months: string[]; items: Item[]; amount: number; status: 'pending' | 'completed' | 'cancelled'; requested_on: string; completed_on: string | null; payment_ref: string | null; cancelled_reason: string | null;
  method?: string | null; mt5_account?: string | null; upi_id?: string | null; bank_details?: BankDetails | null }

const WAYS: [PayMethod, string][] = [['bank', 'Bank'], ['upi', 'UPI'], ['cash', 'Cash'], ['mt5', 'MT5']];
export const monthText = (m: string) => MONTHS[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
export const KindTag = ({ r }: { r: { kind?: string } }) => r.kind === 'bonus' ? <Badge cls="b-blue">IB bonus</Badge> : <Badge cls="b-grey">ROI</Badge>;
export const RoiBadge = ({ s }: { s: string }) => s === 'completed' ? <Badge cls="b-green">Payment fulfilled</Badge> : s === 'cancelled' ? <Badge cls="b-grey">Cancelled</Badge> : <Badge cls="b-amber">Payment processed</Badge>;

export function RequestRoi() {
  const { profile } = useAuth();
  const act = useAction();
  const q = useQuery(async () => {
    const [opts, reqs, people] = await Promise.all([
      rpc<Options>('roi_request_options'),
      fetchAll<RoiRequest>((a, b) => api.from('roi_requests').select('*').order('requested_at', { ascending: false }).range(a, b)),
      fetchAll<{ id: string; full_name: string }>((a, b) => api.from('profiles').select('id,full_name').range(a, b))
    ]);
    return { opts, reqs, names: new Map(people.map(p => [p.id, p.full_name])) };
  }, []);
  const [pick, setPick] = useState<Record<string, string[]>>({});
  const [how, setHow] = useState<Record<string, PayMethod>>({});
  const [pays, setPays] = useState<Record<string, PayDetails>>({});
  const [tried, setTried] = useState<Record<string, boolean>>({});
  const [useLast, setUseLast] = useState<Record<string, 'bank' | 'upi' | null>>({});
  const [forWho, setForWho] = useState<'me' | 'subs' | 'bonus' | null>(null);
  const [sel, setSel] = useState<string[]>([]);

  const head = <PageHead crumbs={['Request ROI']} title="Request ROI" sub="Request the ROI of a month after it ends (in November → October). ROI is paid only after you request it; months you have not requested stay here so you can request them together." />;
  if (q.error) return <>{head}<ErrorNote msg={q.error} retry={q.reload} /></>;
  if (!q.data) return <>{head}<Loading /></>;
  const { opts, reqs, names } = q.data;
  const chosen = (p: Person) => pick[p.id] ?? p.months.map(m => m.month);
  const toggle = (p: Person, m: string) => { const c = chosen(p); setPick({ ...pick, [p.id]: c.includes(m) ? c.filter(x => x !== m) : [...c, m] }); };
  const send = async (ps: Person[]) => {
    const withMonths = ps.filter(p => chosen(p).length && p.months.length);
    if (!withMonths.length) return;
    setTried(t => ({ ...t, ...Object.fromEntries(withMonths.map(p => [p.id, true])) }));
    if (withMonths.some(p => !how[p.id] || Object.keys(payErrors(how[p.id], pays[p.id] || emptyPay(), true)).length)) return;
    // one call per set of months (an IB's bulk request for several people with the same months goes together)
    const r = await act.run(async () => {
      for (const p of withMonths) await rpc('request_roi', { ...(p.kind === 'bonus' ? { p_kind: 'bonus' } : { p_investor: p.id }), p_months: chosen(p), p_method: how[p.id], ...payArgs(how[p.id], pays[p.id] || emptyPay()) });
      return true;
    }, [withMonths[0].kind === 'bonus' ? 'IB bonus requested' : 'ROI requested', `${withMonths.length === 1 ? withMonths[0].name : withMonths.length + ' people'} · the company pays it and you see it here`]);
    if (r) { setPick({}); setHow({}); setPays({}); setTried({}); setUseLast({}); setSel([]); refreshAll(); q.reload(); }
  };
  const me = opts.people.find(p => p.self);
  const subs = opts.people.filter(p => !p.self);
  const canPick = subs.filter(p => p.months.length);
  const picked = subs.filter(p => sel.includes(p.id) && p.months.length);
  // the IB's own bonus, as one "person" (kept apart from their own ROI)
  const bonus: Person | null = opts.bonus ? { ...opts.bonus, id: 'bonus:' + opts.bonus.id, self: true, kind: 'bonus' } : null;
  const isIb = subs.length > 0 || !!bonus;
  // an IB with no ROI of their own starts on their sub-investors
  const mode = !me ? 'subs' : !isIb ? 'me' : forWho ?? (me.months.length ? 'me' : subs.length ? 'subs' : 'bonus');
  // each person's ROI in their own currency (AED investors in AED); an IB bonus keeps INR and AED apart
  const ownId = (p: Person) => (p.kind === 'bonus' ? p.id.slice(6) : p.id);
  // the month's amount split by currency (a person with INR and AED investments sees "₹X + AED Y")
  const zc = (p: Person) => (p.kind !== 'bonus' && isAedInvestor(ownId(p)) ? 'AED' : 'INR') as 'INR' | 'AED';
  const fmtMonth = (p: Person, m: MonthOpt) => (m.amount_inr != null ? moneyBoth(m.amount_inr, m.amount_aed, false, zc(p)) : moneyOf(m.amount, ownId(p)));
  const fmtTotal = (p: Person, list?: MonthOpt[]) => { const ms = list || p.months.filter(m => chosen(p).includes(m.month));
    return ms.every(m => m.amount_inr != null) ? moneyBoth(ms.reduce((x, m) => x + Number(m.amount_inr || 0), 0), ms.reduce((x, m) => x + Number(m.amount_aed || 0), 0), false, zc(p)) : moneyOf(ms.reduce((x, m) => x + m.amount, 0), ownId(p)); };
  const fmtMany = (ps: Person[]) => { let i = 0, a = 0; ps.forEach(p => p.months.filter(m => chosen(p).includes(m.month)).forEach(m => { if (m.amount_inr != null) { i += Number(m.amount_inr); a += Number(m.amount_aed || 0); } else if (isAedInvestor(p.id)) a += m.amount; else i += m.amount; })); return moneyBoth(i, a); };

  const card = (p: Person, title: string) => { const b = p.kind === 'bonus', w = b ? 'IB bonus' : 'ROI'; return (
    <div className="card" key={p.id}>
      <div className="card-h"><h3>{title}</h3><div className="r">{p.months.length ? <b>{fmtTotal(p)}</b> : null}</div></div>
      <div className="card-b form">
        {!p.months.length ? <p className="hint">No {w} to request right now. Months that have ended and are not requested yet appear here.</p> : <>
          <div className="chips" role="group" aria-label="Months">
            {p.months.map(m => <button key={m.month} type="button" className={'chip ' + (chosen(p).includes(m.month) ? 'on' : '')} onClick={() => toggle(p, m.month)}>{monthText(m.month)} · {fmtMonth(p, m)}</button>)}
          </div>
          <div className="tbl"><table>
            <thead><tr><th>Month</th>{b && <th>Investor</th>}<th>Investment</th><th>{b ? 'Bonus' : 'ROI'}</th><th className="n">Amount</th></tr></thead>
            <tbody>{p.months.filter(m => chosen(p).includes(m.month)).flatMap(m => m.items.map(it => (
              <tr key={(it.bonus_id || it.payout_id || it.investment_id || it.code) + m.month}><td>{monthText(m.month)}</td>{b && <td>{it.investor}</td>}<td className="mono">{it.code}</td><td>{rateShort(it.rate)}</td><td className="n">{it.currency ? moneyIn(it.amount, it.currency) : moneyOf(it.amount, ownId(p))}</td></tr>)))}</tbody>
          </table></div>
          <p className="hint">{b ? 'Your total IB bonus for the chosen month(s), from everyone under you.' : 'Released highest ROI first.'}</p>
          {(() => {
            // the bank details and the UPI ID used last time for this person (their latest request paid that way)
            const lastBank = reqs.find(r => r.investor_id === p.id && r.method === 'bank' && r.bank_details && r.bank_details.account);
            const lastUpi = reqs.find(r => r.investor_id === p.id && r.method === 'upi' && r.upi_id);
            if (!lastBank && !lastUpi) return null;
            const forName = p.self || b ? '' : ` for ${p.name}`;
            const tick = (kind: 'bank' | 'upi', v: boolean) => {
              setUseLast({ ...useLast, [p.id]: v ? kind : null });
              const src = kind === 'bank' ? lastBank! : lastUpi!;
              if (v) { setHow({ ...how, [p.id]: kind }); setPays({ ...pays, [p.id]: payFrom(src) }); }
              else setPays({ ...pays, [p.id]: emptyPay() });
            };
            const bd = lastBank?.bank_details;
            return (
              <div style={{ display: 'grid', gap: 8 }}>
                {lastBank && bd && <label className="check" style={{ alignItems: 'flex-start' }}>
                  <input type="checkbox" checked={useLast[p.id] === 'bank'} onChange={e => tick('bank', e.target.checked)} />
                  <span>Fill in my last bank details{forName}
                    <span className="sub" style={{ display: 'block' }}>{bd.name} · A/c {bd.account} · IFSC {bd.ifsc}{bd.branch ? ' · ' + bd.branch : ''}</span></span>
                </label>}
                {lastUpi && <label className="check" style={{ alignItems: 'flex-start' }}>
                  <input type="checkbox" checked={useLast[p.id] === 'upi'} onChange={e => tick('upi', e.target.checked)} />
                  <span>Fill in my last UPI ID{forName}
                    <span className="sub" style={{ display: 'block' }}>{lastUpi.upi_id}</span></span>
                </label>}
              </div>
            );
          })()}
          <Field label={`How should the ${w} be paid? *`} err={tried[p.id] && !how[p.id] ? 'Choose bank, UPI, cash or MT5.' : null}>
            <PayChips ways={WAYS} value={how[p.id] || ''} onChange={m => setHow({ ...how, [p.id]: m })} />
          </Field>
          {how[p.id] && <PayFields method={how[p.id]} d={pays[p.id] || emptyPay()} onChange={d => setPays({ ...pays, [p.id]: d })} tried={!!tried[p.id]} required amount={fmtTotal(p)} />}
        </>}
      </div>
    </div>
  ); };

  return (
    <>
      {head}
      {me && isIb && (
        <div className="card"><div className="card-b">
          <Field label="Requesting for">
            <div className="chips" role="radiogroup">
              <button type="button" role="radio" aria-checked={mode === 'me'} className={'chip ' + (mode === 'me' ? 'on' : '')} onClick={() => setForWho('me')}>Myself</button>
              {subs.length > 0 && <button type="button" role="radio" aria-checked={mode === 'subs'} className={'chip ' + (mode === 'subs' ? 'on' : '')} onClick={() => setForWho('subs')}>My sub-investors</button>}
              {bonus && <button type="button" role="radio" aria-checked={mode === 'bonus'} className={'chip ' + (mode === 'bonus' ? 'on' : '')} onClick={() => setForWho('bonus')}>My IB bonus{bonus.months.length ? ' · ' + fmtTotal(bonus, bonus.months) : ''}</button>}
            </div>
          </Field>
        </div></div>
      )}
      {mode === 'me' && me && <>
        {card(me, 'My ROI')}
        {me.months.length > 0 && <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={act.busy || !chosen(me).length} onClick={() => send([me])}>{act.busy ? 'Sending…' : `Request ${fmtTotal(me)}`}</button>}
      </>}
      {mode === 'subs' && <>
        <div className="card">
          <div className="card-h"><h3>My sub-investors</h3><div className="r">{picked.length} selected</div></div>
          <div className="card-b form">
            <p className="hint">Choose who to request for. They are notified and see the request too.</p>
            {!subs.length ? <p className="hint">No sub-investors yet.</p> : <div style={{ display: 'grid', gap: 6 }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
                <input type="checkbox" disabled={!canPick.length} checked={canPick.length > 0 && picked.length === canPick.length}
                  onChange={e => setSel(e.target.checked ? canPick.map(p => p.id) : [])} />Select all
              </label>
              {subs.map(p => (
                <label key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', opacity: p.months.length ? 1 : 0.55 }}>
                  <input type="checkbox" disabled={!p.months.length} checked={sel.includes(p.id) && p.months.length > 0}
                    onChange={e => setSel(e.target.checked ? [...sel, p.id] : sel.filter(x => x !== p.id))} />
                  <span>{p.name} <span className="muted mono">{p.code}</span></span>
                  <span className="muted" style={{ marginLeft: 'auto' }}>{p.months.length ? fmtTotal(p, p.months) : 'nothing to request'}</span>
                </label>
              ))}
            </div>}
          </div>
        </div>
        {picked.map(p => card(p, p.name + ' · ' + p.code))}
        {picked.length > 0 && <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={act.busy} onClick={() => send(picked)}>{act.busy ? 'Sending…' : `Request for ${picked.length === 1 ? picked[0].name : picked.length + ' people'} · ${fmtMany(picked)}`}</button>}
      </>}
      {mode === 'bonus' && bonus && <>
        {card(bonus, 'My IB bonus')}
        {bonus.months.length > 0 && <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={act.busy || !chosen(bonus).length} onClick={() => send([bonus])}>{act.busy ? 'Sending…' : `Request IB bonus ${fmtTotal(bonus)}`}</button>}
      </>}
      <div className="card" style={{ marginTop: 18 }}>
        <div className="card-h"><h3>My requests</h3></div>
        {!reqs.length ? <div className="card-b"><Empty title="No requests yet">Your ROI requests appear here.</Empty></div> : (
          <div className="tbl"><table>
            <thead><tr><th>Request</th><th>For</th><th>Months</th><th className="n">Amount</th><th>Paid by</th><th>Status</th><th /></tr></thead>
            <tbody>{reqs.map(r => (
              <tr key={r.id}>
                <td className="mono">{r.code} <KindTag r={r} /><span className="sub">{date(r.requested_on)}</span></td>
                <td>{r.investor_id === profile?.id ? 'Me' : names.get(r.investor_id) || '—'}</td>
                <td>{r.months.map(monthText).join(', ')}</td>
                <td className="n"><b>{moneyIn(r.amount, (r.currency || (isAedInvestor(r.investor_id) ? 'AED' : 'INR')) as 'INR' | 'AED')}</b></td>
                <td><PayView r={r} /></td>
                <td><RoiBadge s={r.status} />{r.status === 'completed' && <span className="sub">{date(r.completed_on)}{r.payment_ref ? ' · ' + r.payment_ref : ''}</span>}</td>
                <td>{r.status === 'pending' && <button className="btn sm" disabled={act.busy} onClick={async () => { const x = await act.run(() => rpc('cancel_roi_request', { p_id: r.id, p_reason: 'Cancelled by the requester' }), ['Request cancelled', r.code]); if (x !== undefined) { refreshAll(); q.reload(); } }}>Cancel</button>}</td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
