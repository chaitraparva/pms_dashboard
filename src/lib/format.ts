// Formatting helpers. Currency and locale come from Settings (edited by the Super Admin).
import type { Investment, Settings } from './types';

let CUR = 'INR';
let LOC = 'en-IN';
let TZ = 'Asia/Kolkata';
export function configureFormat(s: Pick<Settings, 'currency' | 'locale' | 'timezone'> | null) {
  if (!s) return;
  CUR = s.currency || 'INR'; LOC = s.locale || 'en-IN'; TZ = s.timezone || 'UTC';
}

/* Display currency (Super Admin pages only): amounts are always saved in INR; when AED is chosen they are shown divided by
   the INR-per-AED rate the Super Admin sets in Settings. Nothing saved is converted. */
let VIEW_AED = 0; // INR per 1 AED while AED is shown; 0 = show INR
export function setDisplayCurrency(cur: 'INR' | 'AED', inrPerAed: number) { VIEW_AED = cur === 'AED' && inrPerAed > 0 ? inrPerAed : 0; }
export const displayCurrency = (): 'INR' | 'AED' => (VIEW_AED ? 'AED' : 'INR');

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function money(v: number | string | null | undefined): string {
  if (VIEW_AED) {
    const a = Number(v ?? 0) / VIEW_AED;
    return (a < 0 ? '−' : '') + 'AED ' + new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(a));
  }
  const n = Number(v ?? 0);
  try {
    return new Intl.NumberFormat(LOC, { style: 'currency', currency: CUR, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n).replace('-', '−');
  } catch {
    return n.toFixed(2);
  }
}

/** Compact money for KPI tiles: ₹12.4L / ₹1.2Cr for INR, 1.2M elsewhere. */
export function moneyShort(v: number | string | null | undefined): string {
  if (VIEW_AED) {
    const x = Number(v ?? 0) / VIEW_AED, ax = Math.abs(x), sg = x < 0 ? '−' : '';
    if (ax >= 1e6) return sg + 'AED ' + (ax / 1e6).toFixed(2) + 'M';
    if (ax >= 1e4) return sg + 'AED ' + (ax / 1e3).toFixed(1) + 'K';
    return money(v);
  }
  const n = Number(v ?? 0), a = Math.abs(n), sign = n < 0 ? '−' : '';
  const sym = currencySymbol();
  if (CUR === 'INR') {
    if (a >= 1e7) return sign + sym + (a / 1e7).toFixed(2) + 'Cr';
    if (a >= 1e5) return sign + sym + (a / 1e5).toFixed(2) + 'L';
    return money(n);
  }
  if (a >= 1e9) return sign + sym + (a / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return sign + sym + (a / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return sign + sym + (a / 1e3).toFixed(1) + 'K';
  return money(n);
}

/* AED investors: every amount of an investor set to AED is shown in AED (saved amounts are AED × the fixed rate), never in
   INR; amounts of INR investors in INR. Totals keep the two apart ("₹X + AED Y"), never added together. */
const AED_SET = new Set<string>();
let AED_K = 25;
export function setAedInvestors(ids: string[], rate: number) { AED_SET.clear(); ids.forEach(i => AED_SET.add(i)); if (rate > 0) AED_K = rate; }
/** Investments with their own currency (a person with both INR and AED investments): investment id → currency. */
const INV_CUR = new Map<string, 'INR' | 'AED'>();
export function setInvestmentCurrencies(rows: { id: string; currency?: string | null }[]) { INV_CUR.clear(); rows.forEach(r => { if (r.currency === 'AED' || r.currency === 'INR') INV_CUR.set(r.id, r.currency); }); }
/** True for an AED investor, or (given an investment id) an investment in AED. */
/** The investor portal of a person with both INR and AED investments shows one part at a time (never added together); null for everyone else. */
let PORTAL_CUR: 'INR' | 'AED' | null = null;
export const portalCur = () => PORTAL_CUR;
export function setPortalCur(c: 'INR' | 'AED' | null) { PORTAL_CUR = c; }
export const isAedInvestor = (id: string | null | undefined) => !!id && (INV_CUR.has(id) ? INV_CUR.get(id) === 'AED' : AED_SET.has(id));
/** The currency of an investment: its own, else its investor's. */
export const invCurrency = (investmentId: string | null | undefined, investorId: string | null | undefined): 'INR' | 'AED' =>
  investmentId && INV_CUR.has(investmentId) ? INV_CUR.get(investmentId)! : isAedInvestor(investorId) ? 'AED' : 'INR';
/** An amount of one investment, in its currency. */
export const moneyInv = (v: number | string | null | undefined, investmentId: string | null | undefined, investorId: string | null | undefined) => moneyIn(v, invCurrency(investmentId, investorId));
export const aedRate = () => AED_K;
const aedFmt = (a: number) => (a < 0 ? '−' : '') + 'AED ' + new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(a));
/** An amount in the given currency, whatever the page shows. */
export function moneyIn(v: number | string | null | undefined, cur: 'INR' | 'AED'): string {
  if (cur === 'AED') return aedFmt(Number(v ?? 0) / AED_K);
  const keep = VIEW_AED; VIEW_AED = 0; try { return money(v); } finally { VIEW_AED = keep; }
}
export function moneyShortIn(v: number | string | null | undefined, cur: 'INR' | 'AED'): string {
  if (cur === 'AED') {
    const x = Number(v ?? 0) / AED_K, ax = Math.abs(x), sg = x < 0 ? '−' : '';
    if (ax >= 1e6) return sg + 'AED ' + (ax / 1e6).toFixed(2) + 'M';
    if (ax >= 1e4) return sg + 'AED ' + (ax / 1e3).toFixed(1) + 'K';
    return aedFmt(x);
  }
  const keep = VIEW_AED; VIEW_AED = 0; try { return moneyShort(v); } finally { VIEW_AED = keep; }
}
/** An amount of one investor: in AED for an AED investor, in INR otherwise. */
export const moneyOf = (v: number | string | null | undefined, investorId: string | null | undefined) => moneyIn(v, isAedInvestor(investorId) ? 'AED' : 'INR');
export const moneyShortOf = (v: number | string | null | undefined, investorId: string | null | undefined) => moneyShortIn(v, isAedInvestor(investorId) ? 'AED' : 'INR');
/** A total split in two: the INR part and the AED part (both as saved, i.e. the AED part is AED × rate), e.g. "₹1.20Cr + AED 50,000.00". */
export function moneyBoth(inr: number | string | null | undefined, aedSaved: number | string | null | undefined, short = false, zeroIn: 'INR' | 'AED' = 'INR'): string {
  const i = Number(inr || 0), a = Number(aedSaved || 0);
  const fi = short ? moneyShortIn(i, 'INR') : moneyIn(i, 'INR'), fa = short ? moneyShortIn(a, 'AED') : moneyIn(a, 'AED');
  if (!a && !i && zeroIn === 'AED') return fa;
  if (a && !i) return fa;
  if (!a) return fi;
  return fi + ' + ' + fa;
}
/** Adds up rows per currency: [INR part, AED part as saved]. */
export function sumBoth<T>(rows: T[], amount: (r: T) => number, investorId: (r: T) => string | null | undefined): [number, number] {
  let i = 0, a = 0;
  rows.forEach(r => { const v = Number(amount(r) || 0); if (isAedInvestor(investorId(r))) a += v; else i += v; });
  return [Math.round(i * 100) / 100, Math.round(a * 100) / 100];
}

export function currencySymbol(): string {
  try {
    const p = new Intl.NumberFormat(LOC, { style: 'currency', currency: CUR }).formatToParts(0).find(x => x.type === 'currency');
    return p ? p.value : '';
  } catch { return ''; }
}

export function date(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const [, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat(LOC, { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  } catch { return iso; }
}
export const rate = (r: number | string) => Number(r).toFixed(2) + '% / month';
export const pct = (r: number | string) => Number(r).toFixed(2) + '%';

/** Today's date (YYYY-MM-DD) in the company time zone. */
export function today(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch { return new Date().toISOString().slice(0, 10); }
}

/** Calendar-month arithmetic, clamped to month end (matches the database). */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const tm = m - 1 + n, ty = y + Math.floor(tm / 12), mm = ((tm % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, mm + 1, 0)).getUTCDate();
  return `${ty}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}
/** One return period. Returns follow calendar months: an investment that starts on 10 October earns from 11 October
 *  to 31 October (21 of 31 days, pro-rata), then 1–30 November, 1–31 December and so on. With a lock-in, the last period
 *  runs from the 1st of the maturity month to the maturity date (pro-rata). The start date itself does not earn. */
export interface CalPeriod { k: number; start: string; end: string; days: number; daysInMonth: number; full: boolean }
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDay = (iso: string, n: number) => { const d = new Date(iso.slice(0, 10) + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
/** Calendar-month periods from the day after `start` up to `maturity` (inclusive), or, without a lock-in, up to the month of `upTo`. */
export function calendarPeriods(start: string, maturity: string | null, upTo?: string, max = 1200): CalPeriod[] {
  const out: CalPeriod[] = [];
  if (!start) return out;
  const first = addDay(start, 1);
  const stop = maturity || (upTo ? isoDay(new Date(Date.UTC(+upTo.slice(0, 4), +upTo.slice(5, 7), 0))) : null);
  if (!stop || stop < first) return out;
  let y = +first.slice(0, 4), m = +first.slice(5, 7);
  for (let n = 0; n < max; n++) {
    const monthFirst = `${y}-${String(m).padStart(2, '0')}-01`;
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthLast = `${y}-${String(m).padStart(2, '0')}-${String(dim).padStart(2, '0')}`;
    if (monthFirst > stop) break;
    const s = first > monthFirst ? first : monthFirst, e = stop < monthLast ? stop : monthLast;
    const days = daysBetween(s, e) + 1;
    if (days > 0) out.push({ k: out.length + 1, start: s, end: e, days, daysInMonth: dim, full: days === dim });
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}
/** No trading in December (every year): December earns no ROI and no IB bonus, so it is never billed or released. */
export const isNoRoiMonth = (d: string) => String(d).slice(5, 7) === '12';
/** The return for one period at a monthly rate: a full month earns the whole monthly return, a part month its share of days. */
export const periodAmount = (principal: number, ratePct: number, p: Pick<CalPeriod, 'days' | 'daysInMonth'>) =>
  Math.round((principal * ratePct / 100) * (p.days / p.daysInMonth) * 100 + 1e-9) / 100;

/** A short description of the first return period, e.g. "11 Oct – 31 Oct 2026 (21 of 31 days)". */
export function firstPeriodText(start: string, lockinMonths: number): string {
  if (!start) return '—';
  const p = calendarPeriods(start, lockinMonths > 0 ? addMonths(start, lockinMonths) : null, addMonths(start.slice(0, 7) + '-01', 1))[0];
  if (!p) return '—';
  const d = (x: string) => +x.slice(8, 10) + ' ' + MONTHS[+x.slice(5, 7) - 1];
  return `${d(p.start)} – ${d(p.end)} ${p.end.slice(0, 4)}${p.full ? '' : ` (${p.days} of ${p.daysInMonth} days)`}`;
}

/** Simple interest per month on the original principal, rounded half away from zero to 2 decimals. */
export function monthlyReturn(principal: number, ratePct: number): number {
  const x = (principal * ratePct) / 100;
  return Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9) / 100;
}

export const initials = (name: string) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join('') || '?';
export const ordinal = (d: number) => d + (d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th');

/** True once the lock-in end date has been reached. Unlocking is a status only; it never moves money. */
export function isUnlocked(i: Pick<Investment, 'status' | 'lockin_end_date'>, t = today()): boolean {
  return ['active', 'matured', 'redemption_requested', 'redemption_processing'].includes(i.status) && !!i.lockin_end_date && i.lockin_end_date <= t;
}

/** The state label of an investment, derived from status and dates. */
export function investmentLabel(i: Investment, approachingDays: number, t = today()): string {
  switch (i.status) {
    case 'pending_funding': return 'Pending funding';
    case 'redeemed': return 'Closed';
    case 'cancelled': return 'Cancelled';
  }
  if (isUnlocked(i, t)) return 'Unlocked';
  if (i.maturity_date && daysBetween(t, i.maturity_date) <= approachingDays) return 'Unlocking soon';
  return 'Locked';
}
export const INV_BADGE: Record<string, string> = {
  'Locked': 'b-violet sq', 'Unlocking soon': 'b-amber', 'Unlocked': 'b-green', 'Closed': 'b-grey', 'Cancelled': 'b-grey', 'Pending funding': 'b-grey'
};
/** Lock-in period in words: 6 months, 1 year (12 months). */
export const lockinText = (m: number) => (!m ? 'No lock-in' : m === 12 ? '1 year (12 months)' : m % 12 === 0 ? `${m / 12} years (${m} months)` : `${m} months`);
/** Monthly rate as a short label: 2%, 3.3%, 4%, 5%, 6%. */
export const rateShort = (r: number | string) => String(Number(Number(r).toFixed(4))) + '%';
/** How the investor takes their monthly ROI. */
export const ROI_WAY: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer' };
export const roiWayText = (m?: string | null, upi?: string | null) => (m ? ROI_WAY[m] + (m === 'upi' && upi ? ' · ' + upi : '') : '');
export const PAY_BADGE: Record<string, [string, string]> = {
  accrued: ['Earned', 'b-grey'], approved: ['Approved', 'b-blue'], processing: ['Payment processed', 'b-amber'], paid: ['Payment fulfilled', 'b-green'], failed: ['Failed', 'b-red'], cancelled: ['Reversed', 'b-grey']
};
export const LEDGER_BADGE: Record<string, [string, string]> = {
  confirmed: ['Confirmed', 'b-green'], pending: ['Pending', 'b-amber'], posted: ['Posted', 'b-grey'], failed: ['Failed', 'b-red'], reversed: ['Reversed', 'b-grey']
};
export const LEDGER_TYPE: Record<string, string> = {
  deposit: 'Deposit', allocation: 'Investment allocation', return_accrual: 'Return earned', return_payout: 'Return payout',
  redemption_request: 'Principal request (closed)', principal_redemption: 'Principal repaid', refund: 'Refund', adjustment: 'Adjustment', fee: 'Fee', reversal: 'Reversal'
};

/* ---------- introducer bonus split ----------
   The Super Admin sets the bonus % on each plan. That part of the monthly rate goes to whoever introduced the investor
   instead of the investor; the total paid out stays the plan rate. */
/** Starting bonus for the standard plans (only used to fill in new plans and older data; the Super Admin can change it). */
export const DEFAULT_BONUS: Record<string, number> = { '2': 0.5, '3.3': 1, '4': 1, '5': 1.5, '6': 2 };
export const defaultBonus = (planRate: number | string) => DEFAULT_BONUS[String(Number(planRate))] || 0;
/** The standard plans: [code, name, monthly rate]. */
export const STANDARD_PLANS: [string, string, number][] = [
  ['P2', '2% Monthly Plan', 2], ['P33', '3.3% Monthly Plan', 3.3], ['P4', '4% Monthly Plan', 4], ['P5', '5% Monthly Plan', 5], ['P6', '6% Monthly Plan', 6]
];
export const STANDARD_RATES = STANDARD_PLANS.map(p => p[2]);
/** The investor's share and the introducer's bonus share of a plan's monthly rate. */
export function splitRate(planRate: number | string, bonusRate: number | string | null | undefined): { investor: number; bonus: number } {
  const r = Number(planRate), bonus = Math.max(0, Math.min(r, Number(bonusRate || 0)));
  return { investor: Math.round((r - bonus) * 10000) / 10000, bonus };
}
/** Monthly amounts of the split. Investor + bonus always equals the full plan return. */
export function splitReturn(principal: number, planRate: number | string, bonusRate: number | string | null | undefined): { total: number; investor: number; bonus: number } {
  const { investor } = splitRate(planRate, bonusRate);
  const total = monthlyReturn(principal, Number(planRate)), mine = monthlyReturn(principal, investor);
  return { total, investor: mine, bonus: Math.round((total - mine) * 100) / 100 };
}
/** The plan name an investor sees, e.g. "6% Monthly Plan" with a 2% bonus becomes "4% Monthly Plan". */
export function investorPlanName(name: string, planRate: number | string, bonusRate: number | string | null | undefined): string {
  const { investor, bonus } = splitRate(planRate, bonusRate);
  if (!bonus || !name) return name;
  const esc = String(Number(planRate)).replace('.', '\\.');
  return name.replace(new RegExp('(^|[^\\d.])' + esc + '(?:\\.0+)?\\s*%', 'g'), '$1' + investor + '%');
}

/** For Excel: an investor's amount in their own currency (AED investors in AED), and that currency. */
export const csvAmount = (v: number | string | null | undefined, investorId: string | null | undefined) => (Number(v || 0) / (isAedInvestor(investorId) ? AED_K : 1)).toFixed(2);
export const curCode = (investorId: string | null | undefined) => (isAedInvestor(investorId) ? 'AED' : 'INR');
/** Adds up rows by a currency of each row: [INR part, AED part as saved]. */
export function sumByCur<T>(rows: T[], amount: (r: T) => number, cur: (r: T) => 'INR' | 'AED'): [number, number] {
  let i = 0, a = 0;
  rows.forEach(r => { const v = Number(amount(r) || 0); if (cur(r) === 'AED') a += v; else i += v; });
  return [Math.round(i * 100) / 100, Math.round(a * 100) / 100];
}
/** For Excel: an investment's amount in its own currency. */
export const csvInv = (v: number | string | null | undefined, investmentId: string | null | undefined, investorId: string | null | undefined) => (Number(v || 0) / (invCurrency(investmentId, investorId) === 'AED' ? AED_K : 1)).toFixed(2);
/** A person's total made of their investments: "₹X + AED Y" when they have both, else in the one currency (zero in their own). */
export function personMoney<T extends { id: string }>(rows: T[], amount: (r: T) => number, investorId: string, short = false): string {
  const [i, a] = sumByCur(rows, amount, r => invCurrency(r.id, investorId));
  return moneyBoth(i, a, short, isAedInvestor(investorId) ? 'AED' : 'INR');
}
