import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { hrApi, openFile, type HrPayslips, type Payslip } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Grid, PageHead, Section, Stat } from '@/components/hr/ui';
import { money, monthLabel, nice, range, today } from '@/lib/hrFormat';
import { payslipPdf } from '@/lib/hrPdf';

const fyStart = (country: string) => {
  const t = today();
  const y = Number(t.slice(0, 4));
  if (country === 'IN') return t.slice(5) >= '04-01' ? `${y}-04-01` : `${y - 1}-04-01`;
  return t.slice(5) >= '07-01' ? `${y}-07-01` : `${y - 1}-07-01`;
};

export default function HrPayslipsPage() {
  const q = useQuery({ queryKey: ['hr', 'payslips'], queryFn: hrApi.payslips });
  const [open, setOpen] = useState<string | null>(null);
  if (q.isLoading) return <div className="ec-page"><LoadingBlock /></div>;
  if (q.isError || !q.data) return <div className="ec-page"><ErrorState onRetry={() => q.refetch()} /></div>;
  const p = q.data;
  const c = p.employee.country;
  const isIN = c === 'IN';
  const paid = p.slips.filter((s) => s.status === 'PUBLISHED');
  const last = paid.find((s) => s.payDate <= today());
  const fy = paid.filter((s) => s.payDate >= fyStart(c));
  const m = (n: number, cur: string) => money(n, cur, c);

  return (
    <div className="ec-page">
      <PageHead
        eyebrow="Pay"
        title="Payslips"
        sub={
          isIN
            ? 'Paid monthly in Indian rupees on the 2nd working day of the following month. Pay is worked out on paid days in the month.'
            : c === 'AU'
              ? `Paid fortnightly on Thursday${p.settings.superFund ? ` · super paid to ${p.settings.superFund} at ${p.settings.superRate}%` : ''}`
              : 'Paid fortnightly on Thursday (Melbourne time) in your local currency. Pay is worked out in Australian dollars and converted before it’s sent from Australia.'
        }
      />
      <Grid min={220}>
        <Stat title="Last net pay" tone="ok" value={last ? m(last.net, last.currency) : 'No pay yet'} meta={last ? `Paid ${nice(last.payDate)}` : '—'} />
        <Stat title="Gross this financial year" value={m(fy.reduce((a, s) => a + s.gross, 0), isIN ? 'INR' : 'AUD')} meta={isIN ? 'Since 1 April (Indian financial year)' : 'Since 1 July'} />
        {c === 'AU' && <Stat title="Super this financial year" value={m(fy.reduce((a, s) => a + s.super, 0), 'AUD')} meta="Employer contributions" />}
      </Grid>
      <Section title="Recent payslips" sub="Select a payslip to see the breakdown">
        {p.slips.length === 0 ? (
          <Empty>No payslips yet.</Empty>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Pay date</th>
                  <th>{isIN ? 'Month' : 'Period'}</th>
                  <th>Gross</th>
                  <th>Tax</th>
                  <th>Net</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {p.slips.map((s) => {
                  const k = s.id ?? s.periodKey;
                  return (
                    <Fragment key={k}>
                      <tr style={{ cursor: 'pointer' }} tabIndex={0} onClick={() => setOpen(open === k ? null : k)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen(open === k ? null : k)}>
                        <td>{nice(s.payDate)}</td>
                        <td>{s.currency === 'INR' && s.data.kind === 'month' ? monthLabel(s.periodFrom.slice(0, 7)) : range(s.periodFrom, s.periodTo)}</td>
                        <td>{m(s.gross, s.currency)}</td>
                        <td>{m(s.tax, s.currency)}</td>
                        <td><b>{m(s.net, s.currency)}</b></td>
                        <td>{s.status === 'ESTIMATE' ? <Chip tone="warn">Estimate</Chip> : <Chip tone="ok">Paid</Chip>}</td>
                      </tr>
                      {open === k && (
                        <tr>
                          <td colSpan={6}>
                            <Detail s={s} p={p} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}

function Detail({ s, p }: { s: Payslip; p: HrPayslips }) {
  const d = s.data as Record<string, number | string | Record<string, number> | undefined>;
  const m = (n: number) => money(n, s.currency, p.employee.country);
  const rows: [string, string][] = [];
  if (d.kind === 'month') {
    rows.push(['Monthly gross salary', m(Number(d.monthly))], ['Days in month', String(d.dim)], ['Paid days', String(d.paidDays)], ['LOP days', `${d.lopDays} · −${m(Number(d.lopAmt))}`]);
    if (Number(d.dpDays)) rows.push(['Double pay days', `${d.dpDays} · +${m(Number(d.dpAmt))}`]);
    if (Number(d.preJoin)) rows.push(['Before joining', `${d.preJoin} day(s) · −${m(Number(d.preAmt))}`]);
    rows.push(['Gross for the month', m(s.gross)]);
  } else if (d.kind === 'fortnight') {
    rows.push(['Days worked', `${d.daysWorked} of ${d.workingDays}`], ['Unpaid days', String(d.unpaidDays)], ['Ordinary hours', `${d.ordHours} h × ${m(Number(d.rate))}`]);
    if (Number(d.otHours)) rows.push(['Overtime (150%)', `${d.otHours} h · ${m(Number(d.otHours) * Number(d.rate) * 1.5)}`]);
    rows.push(['Gross pay', m(s.gross)]);
    if (p.employee.country === 'AU') rows.push(['Annual leave accrued', `${d.alAccrued} h`], ['Personal leave accrued', `${d.plAccrued} h`]);
  } else rows.push(['Gross pay', m(s.gross)]);
  rows.push([p.employee.country === 'AU' ? 'PAYG withheld' : 'Tax withheld', m(s.tax)]);
  if (s.deductions) rows.push(['Other deductions', m(s.deductions)]);
  if (s.super) rows.push([`Super (${p.settings.superRate}%)`, m(s.super)]);
  rows.push(['Paid to', p.payTo], ['Net pay', `${m(s.net)}${s.status === 'ESTIMATE' ? ' (estimate)' : ''}`]);
  return (
    <div style={{ padding: '6px 0 10px' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: '4px 24px' }}>
        {rows.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', borderBottom: '1px solid rgba(var(--w),.06)', fontSize: 13.5 }}>
            <span className="muted">{k}</span>
            <span>{v}</span>
          </div>
        ))}
      </div>
      {d.kind === 'month' && (
        <p className="muted" style={{ fontSize: 12.5, margin: '10px 0 0' }}>
          Paid days = days in month{Number(d.preJoin) ? ' − days before joining' : ''} − LOP days{Number(d.dpDays) ? ' + double-pay days' : ''}. Gross = {m(Number(d.monthly))} ÷ {String(d.dim)} × {String(d.paidDays)}.{' '}
          {d.marked ? 'Based on attendance marked by HR.' : 'Based on your roster and approved leave until HR marks attendance.'} LOP comes from LWP and NCNS (1 day each), and HD and UPL (half a day each).
          {s.status === 'ESTIMATE' && ' This month isn’t finished, so the figures may change.'}
        </p>
      )}
      {typeof d.note === 'string' && d.note && <p className="muted" style={{ fontSize: 12.5, margin: '10px 0 0' }}>{d.note}</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn bg sm"
          onClick={() => payslipPdf(s, p.employee, p.employer, p.payTo, { superFund: p.settings.superFund, payrollContact: p.settings.payrollContact }).catch(() => toast.error('Could not create the PDF'))}
        >
          <Download size={14} /> {s.status === 'ESTIMATE' ? 'Download estimate (PDF)' : 'Download payslip PDF'}
        </button>
        {s.hasFile && s.id && (
          <button type="button" className="btn bg sm" onClick={() => openFile(hrApi.payslipFilePath(s.id!))}>
            <FileText size={14} /> Payslip from HR
          </button>
        )}
      </div>
    </div>
  );
}
