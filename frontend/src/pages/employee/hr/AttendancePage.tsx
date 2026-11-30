import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi, openFile, type HrAttendance, type LeaveItem, type Shift } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Bar, Chip, Empty, Err, Field, Grid, MonthNav, PageHead, Row2, Section, Stat, act } from '@/components/hr/ui';
import { dow, isSL, LEAVE_TONE, leaveLabel, monthLabel, msHM, range, t12, thisMonth, timeIn, today, weekdayShort } from '@/lib/hrFormat';

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LEAVE_TYPES = ['Annual leave', 'Personal / carer’s leave', 'Compassionate leave', 'Unpaid leave'];

/** Monday-first month grid. */
function MonthGrid<T extends { date: string }>({ days, render }: { days: T[]; render: (d: T) => React.ReactNode }) {
  if (!days.length) return null;
  const lead = (dow(days[0].date) + 6) % 7;
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(84px, 1fr))', gap: 6, minWidth: 620 }}>
        {WEEK.map((w) => (
          <div key={w} className="eyebrow" style={{ textAlign: 'center' }}>{w}</div>
        ))}
        {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
        {days.map((d) => (
          <div
            key={d.date}
            style={{
              minHeight: 74,
              borderRadius: 10,
              padding: 8,
              background: 'rgba(var(--w),.03)',
              border: d.date === today() ? '1.5px solid var(--brand)' : '1px solid rgba(var(--w),.07)',
              fontSize: 12,
            }}
          >
            <div className="disp" style={{ fontWeight: 600, fontSize: 13 }}>{Number(d.date.slice(8))}</div>
            {render(d)}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function HrAttendancePage() {
  const [ym, setYm] = useState(thisMonth());
  const q = useQuery({ queryKey: ['hr', 'attendance', ym], queryFn: () => hrApi.attendance(ym) });
  const formRef = useRef<HTMLDivElement>(null);
  const [prefill, setPrefill] = useState<{ type: string; start: string; end: string; note: string; resubmit?: LeaveItem } | null>(null);

  return (
    <div className="ec-page">
      <PageHead eyebrow="Roster, logins, attendance and leave" title="Attendance" sub={monthLabel(ym)} right={<MonthNav ym={ym} onChange={setYm} />} />
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.isError || !q.data ? (
        <ErrorState onRetry={() => q.refetch()} />
      ) : (
        <>
          <Section title="Roster" sub={`${q.data.roster.filter((d) => d.start).length} working days in ${monthLabel(ym)}. Need a swap? Message your manager.`}>
            <MonthGrid<Shift>
              days={q.data.roster}
              render={(d) =>
                d.holiday ? <div style={{ color: 'var(--wT)' }}>Holiday<br />{d.holiday}</div> : d.leave ? <div>On leave<br /><span className="muted">{d.leave}</span></div> : d.off ? <div className="muted">Day off</div> : (
                  <div>
                    {t12(d.start!)}–{t12(d.end!)}
                    <div className="muted">{d.hours?.toFixed(1)} h · {d.breakMin} min break</div>
                  </div>
                )
              }
            />
          </Section>
          <Tracker a={q.data} />
          <AttCard
            a={q.data}
            onSendCert={(run) => {
              setPrefill({ type: 'Personal / carer’s leave', start: run[0], end: run[1], note: 'Medical certificate for sick leave marked on attendance' });
              formRef.current?.scrollIntoView({ behavior: 'smooth' });
            }}
          />
          <BalancesCard a={q.data} />
          <div ref={formRef} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 14, scrollMarginTop: 16 }}>
            <Requests a={q.data} onResubmit={(l) => {
              setPrefill({ type: l.type, start: l.start, end: l.end, note: l.note ?? '', resubmit: l });
              formRef.current?.scrollIntoView({ behavior: 'smooth' });
            }} />
            <LeaveForm a={q.data} prefill={prefill} onDone={() => setPrefill(null)} />
          </div>
        </>
      )}
    </div>
  );
}

function Tracker({ a }: { a: HrAttendance }) {
  const isIN = a.country === 'IN';
  const done = a.logs;
  const hours = done.reduce((s, l) => s + l.workedMs, 0);
  const breaks = done.reduce((s, l) => s + l.breakMs, 0);
  const short = done.filter((l) => l.workedMs < l.targetMs).length;
  return (
    <Section title="Daily login tracker" sub={isIN ? 'Log 9 hours out of your 10-hour day for a full day. Less counts as a half day.' : 'Your clock-ins, breaks and hours logged each day.'}>
      <Grid min={150} style={{ marginBottom: 14 }}>
        <Stat title="Days logged" value={done.length} />
        <Stat title="Hours logged" value={msHM(hours)} />
        <Stat title="Breaks" value={msHM(breaks)} />
        <Stat title={isIN ? 'Half days' : 'Short days'} value={short} tone={short ? 'warn' : undefined} />
      </Grid>
      {a.clock && <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>In progress since {timeIn(a.clock.inAt, a.tz)}.</p>}
      {done.length === 0 ? (
        <Empty>No logins for {monthLabel(a.month)}. Clock in and out on the Home page each day and your hours appear here.</Empty>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%' }}>
            <thead>
              <tr><th>Day</th><th>Login</th><th>Logout</th><th>Breaks</th><th>Logged</th><th>Status</th></tr>
            </thead>
            <tbody>
              {done.map((l) => (
                <tr key={l.date}>
                  <td>{weekdayShort(l.date)} {Number(l.date.slice(8))}</td>
                  <td>{timeIn(l.inAt, a.tz)}</td>
                  <td>{timeIn(l.outAt, a.tz)}</td>
                  <td>{msHM(l.breakMs)} {l.breakMs > 3600e3 && <Chip tone="warn">over 1h</Chip>}</td>
                  <td>{msHM(l.workedMs)}{isIN && <span className="muted"> of 9h</span>}</td>
                  <td>{l.workedMs >= l.targetMs ? <Chip tone="ok">{isIN ? 'Full day' : 'Complete'}</Chip> : <Chip tone="warn">{isIN ? 'Half day' : 'Short'}</Chip>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

const toneColor = (tone: string) => (tone === 'red' ? 'var(--rT)' : tone === 'amber' ? 'var(--wT)' : tone === 'violet' ? '#b9a8ff' : tone === 'grey' ? 'var(--mu)' : 'var(--gT)');

function AttCard({ a, onSendCert }: { a: HrAttendance; onSendCert: (run: [string, string]) => void }) {
  const info = Object.fromEntries(a.attCodes.map((c) => [c.code, c]));
  const counts: Record<string, number> = {};
  let paid = 0;
  let lop = 0;
  let dp = 0;
  for (const c of Object.values(a.codes)) {
    if (!c || !info[c]) continue;
    counts[c] = (counts[c] || 0) + 1;
    paid += info[c].pay;
    if (info[c].pay < 1) lop += 1 - info[c].pay;
    if (info[c].pay > 1) dp += info[c].pay - 1;
  }
  const logs = Object.fromEntries(a.logs.map((l) => [l.date, l]));
  const days = Object.keys(a.codes).sort().map((date) => ({ date }));
  const b = a.balances;
  const lb = b.kind === 'IN' ? `${b.sl.bal}` : `${Math.round(((b.al.available + b.pl.available) / 7.6) * 10) / 10}`;
  return (
    <Section title="Attendance" sub={a.markedByHr ? 'Marked by HR' : a.country === 'IN' ? 'Based on your roster, time clock and approved leave. HR confirms it each month.' : 'Based on your roster and approved leave. HR confirms it each month.'}>
      {a.flags.map((f, i) => (
        <div key={i} style={{ padding: '10px 12px', borderRadius: 10, marginBottom: 8, background: f.tone === 'red' ? 'rgba(255,90,110,.1)' : 'rgba(255,178,74,.1)', color: f.tone === 'red' ? 'var(--rT)' : 'var(--wT)', fontSize: 13.5, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1 }}>{f.text}</span>
          {f.certRun && (
            <button type="button" className="btn bg sm" onClick={() => onSendCert(f.certRun!)}>
              Send certificate
            </button>
          )}
        </div>
      ))}
      <MonthGrid
        days={days}
        render={(d) => {
          const c = a.codes[d.date];
          const l = logs[d.date];
          return (
            <>
              {c ? <div style={{ fontWeight: 600, color: toneColor(info[c]?.tone ?? '') }} title={info[c]?.label}>{c}</div> : <div className="muted">–</div>}
              {l && a.country === 'IN' && (
                <div style={{ color: l.workedMs >= l.targetMs ? 'var(--gT)' : 'var(--wT)' }} title={`Logged ${msHM(l.workedMs)} · breaks ${msHM(l.breakMs)}`}>
                  {msHM(l.workedMs)}
                </div>
              )}
            </>
          );
        }}
      />
      <Grid min={150} style={{ marginTop: 14 }}>
        <Stat title={a.month === thisMonth() ? 'Paid days so far' : 'Paid days'} value={paid} />
        <Stat title="LOP days" value={lop} tone={lop ? 'red' : undefined} />
        <Stat title="Double pay days" value={dp} />
        <Stat title="LB" value={lb} meta={a.country === 'IN' ? 'Sick leave balance' : 'Leave balance (days)'} />
      </Grid>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
        {Object.entries(counts).map(([k, v]) => (
          <Chip key={k}>{k} × {v}</Chip>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>
        {a.attCodes.map((c) => `${c.code} ${c.label}`).join(' · ')} · LB Leave balance
      </p>
    </Section>
  );
}

function BalancesCard({ a }: { a: HrAttendance }) {
  const b = a.balances;
  if (b.kind === 'IN') {
    return (
      <Grid min={220}>
        <Stat title="Planned leave (PL)" value={`${b.pl.bal} days`} meta={<>{b.pl.note}{b.pl.over ? <span style={{ color: 'var(--rT)' }}> · {b.pl.over} over balance</span> : null}</>} />
        <Stat title="Sick leave (SL)" value={`${b.sl.bal} days`} meta="1 each month · lapses 31 March" />
        <Stat title="Comp off (CO)" value={`${b.co.bal} days`} meta={`${b.co.earned} earned · ${b.co.used} used`} />
      </Grid>
    );
  }
  const au = a.country === 'AU';
  return (
    <Grid min={220}>
      <div className="glass card" style={{ padding: 18 }}>
        <div className="eyebrow">Annual leave</div>
        <div className="disp stat" style={{ fontSize: 26, fontWeight: 600, margin: '8px 0' }}>{b.al.available.toFixed(1)} h</div>
        <Bar pct={(b.al.available / 152) * 100} />
        <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{au ? 'Accrues 2.92 hours a week · 152 hours a year' : 'Set by your contract and local law'}</div>
      </div>
      <div className="glass card" style={{ padding: 18 }}>
        <div className="eyebrow">{au ? 'Personal / carer’s leave' : 'Sick and personal leave'}</div>
        <div className="disp stat" style={{ fontSize: 26, fontWeight: 600, margin: '8px 0' }}>{b.pl.available.toFixed(1)} h</div>
        <Bar pct={(b.pl.available / 76) * 100} />
        <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{au ? '76 hours a year · carries over each year' : 'Set by your contract and local law'}</div>
      </div>
      {au && <Stat title="Long service leave" value="0.0 h" meta="Available after 7 years’ service in Victoria" />}
    </Grid>
  );
}

function Requests({ a, onResubmit }: { a: HrAttendance; onResubmit: (l: LeaveItem) => void }) {
  const qc = useQueryClient();
  const list = [...a.leaves].sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  return (
    <Section title="My requests" sub="Most recent first">
      {list.length === 0 ? (
        <Empty>No leave requests yet.</Empty>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%' }}>
            <thead>
              <tr><th>Type</th><th>Dates</th><th>{a.country === 'IN' ? 'Days' : 'Hours'}</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {list.map((l) => (
                <tr key={l.id}>
                  <td>
                    {leaveLabel(l.type, a.country)}
                    {a.country === 'IN' && isSL(l.type) && l.days >= 2 && (
                      <div>
                        {l.hasCert ? (
                          <button type="button" className="linkbtn" style={{ color: 'var(--gT)', fontSize: 12 }} onClick={() => openFile(hrApi.leaveCertPath(l.id))}>Medical certificate</button>
                        ) : (
                          <Chip tone="red">Certificate needed</Chip>
                        )}
                      </div>
                    )}
                  </td>
                  <td>{range(l.start, l.end)}</td>
                  <td>{a.country === 'IN' ? l.days : l.hours.toFixed(1)}</td>
                  <td>
                    <Chip tone={LEAVE_TONE[l.status] ?? 'ns'}>{l.status}</Chip>
                    {l.reason && <div style={{ fontSize: 12, marginTop: 4, color: l.status === 'Resubmit requested' ? '#b9a8ff' : 'var(--rT)' }}>{l.status === 'Resubmit requested' ? 'HR asks: ' : 'Reason: '}{l.reason}</div>}
                  </td>
                  <td>
                    {l.status === 'Pending' && (
                      <button type="button" className="btn bg sm" onClick={async () => { await act(() => hrApi.cancelLeave(l.id)); qc.invalidateQueries({ queryKey: ['hr'] }); }}>
                        Cancel
                      </button>
                    )}
                    {l.status === 'Resubmit requested' && (
                      <button type="button" className="btn bg sm" onClick={() => onResubmit(l)}>Edit and resubmit</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function LeaveForm({ a, prefill, onDone }: { a: HrAttendance; prefill: { type: string; start: string; end: string; note: string; resubmit?: LeaveItem } | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [type, setType] = useState(LEAVE_TYPES[0]);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [cert, setCert] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState<typeof prefill>(null);
  if (prefill !== seen) {
    setSeen(prefill);
    if (prefill) {
      setType(prefill.type);
      setStart(prefill.start);
      setEnd(prefill.end);
      setNote(prefill.note);
      setCert(null);
      setErr(null);
    }
  }
  const resub = prefill?.resubmit;
  const isIN = a.country === 'IN';
  const workDays = useMemo(() => {
    if (!start || !end || end < start) return null;
    const set = new Set(a.roster.filter((d) => d.start).map((d) => d.date));
    let n = 0;
    for (let d = start; d <= end; d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10)) if (set.has(d)) n++;
    return n;
  }, [start, end, a.roster]);
  const needCert = isIN && isSL(type) && (workDays ?? 0) >= 2;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (!start || !(end || start)) return setErr('Choose a first and last day.');
    if ((end || start) < start) return setErr('The last day must be on or after the first day.');
    if (needCert && !cert && !resub?.hasCert) return setErr('Sick leave of 2 or more days needs a medical certificate. Upload it above.');
    setBusy(true);
    try {
      const r = await hrApi.requestLeave({ type, start, end: end || start, note, cert, resubmitOf: resub?.id, keepCert: !!resub?.hasCert && !cert });
      await act(async () => r);
      setStart('');
      setEnd('');
      setNote('');
      setCert(null);
      onDone();
      qc.invalidateQueries({ queryKey: ['hr'] });
    } catch (ex) {
      const m = (ex as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m ?? 'Could not send the request');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Request leave">
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {resub && (
          <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(139,108,255,.12)', fontSize: 13.5 }}>
            Resubmitting your {leaveLabel(resub.type, a.country)} request. HR asked: {resub.reason}{' '}
            <button type="button" className="linkbtn" style={{ color: 'var(--gT)' }} onClick={onDone}>Stop</button>
          </div>
        )}
        <Field label="Leave type">
          <select className="inp" value={type} onChange={(e) => setType(e.target.value)}>
            {LEAVE_TYPES.map((t) => <option key={t} value={t}>{leaveLabel(t, a.country)}</option>)}
          </select>
        </Field>
        <Row2>
          <Field label="First day"><input className="inp" type="date" value={start} onChange={(e) => { setStart(e.target.value); if (!end) setEnd(e.target.value); }} required /></Field>
          <Field label="Last day"><input className="inp" type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} required /></Field>
        </Row2>
        <Field label="Note for your manager (optional)"><textarea className="inp" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} style={{ minHeight: 70 }} /></Field>
        {needCert && (
          <div style={{ padding: 12, borderRadius: 10, border: '1px dashed rgba(var(--w),.2)' }}>
            <b style={{ fontWeight: 500 }}>Medical certificate required</b>
            <p className="muted" style={{ margin: '4px 0 8px', fontSize: 13 }}>Sick leave of 2 or more days needs a medical certificate (JPG, PNG, WEBP or PDF up to 20 MB).</p>
            <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => setCert(e.target.files?.[0] ?? null)} />
            <div className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>{cert ? `✓ ${cert.name} ready to upload` : resub?.hasCert ? '✓ The certificate you sent before is kept' : 'No certificate uploaded yet.'}</div>
          </div>
        )}
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          {workDays === null
            ? 'Pick your dates to see how much leave this uses. Weekends and public holidays aren’t counted.'
            : `This request is ${workDays} working day${workDays === 1 ? '' : 's'} of ${leaveLabel(type, a.country)}.`}
        </p>
        <Err>{err}</Err>
        <button className="btn bp" type="submit" disabled={busy} style={{ justifyContent: 'center' }}>
          {busy ? 'Sending…' : 'Send request'}
        </button>
      </form>
    </Section>
  );
}
