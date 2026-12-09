import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrAdminApi, openFile, type AdminAttendance, type LeaveItem } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Err, Field, Grid, MonthNav, ReasonBox, RowItem, Rows, Section, Stat, act, useConfirm } from '@/components/hr/ui';
import { dow, isSL, LEAVE_TONE, leaveLabel, msHM, range, short, thisMonth, today } from '@/lib/hrFormat';
import { PersonSelect, personLabel, usePeople } from './shared';

const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const toneColor = (tone: string) => (tone === 'red' ? 'var(--rT)' : tone === 'amber' ? 'var(--wT)' : tone === 'violet' ? '#b9a8ff' : tone === 'grey' ? 'var(--mu)' : 'var(--gT)');

export function HrAttendanceTab({ employeeId, setEmployeeId }: { employeeId: string | null; setEmployeeId: (id: string) => void }) {
  const people = usePeople();
  const list = people.data ?? [];
  const id = employeeId ?? list[0]?.employeeId ?? '';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <LeaveCard />
      {people.isLoading ? (
        <LoadingBlock />
      ) : list.length === 0 ? (
        <Section><Empty>No team members yet.</Empty></Section>
      ) : (
        <MonthEditor key={id} employeeId={id} people={list} setEmployeeId={setEmployeeId} />
      )}
    </div>
  );
}

function LeaveCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr-admin', 'leave'], queryFn: hrAdminApi.leave });
  const [mode, setMode] = useState<{ id: string; action: 'decline' | 'resubmit' | 'cancel' } | null>(null);
  const { ask, el } = useConfirm();
  const decide = async (l: LeaveItem, action: 'approve' | 'decline' | 'resubmit' | 'cancel' | 'undo', reason?: string) => {
    if (await act(() => hrAdminApi.decideLeave(l.id, action, reason))) {
      setMode(null);
      qc.invalidateQueries({ queryKey: ['hr-admin'] });
    }
  };
  const items = q.data ?? [];
  const pending = items.filter((l) => l.status === 'Pending').length;
  return (
    <Section title="Leave requests" sub={`${pending} waiting for a decision`}>
      {el}
      {q.isLoading ? (
        <LoadingBlock />
      ) : items.length === 0 ? (
        <Empty>No leave requests yet.</Empty>
      ) : (
        <Rows>
          {items.slice(0, 60).map((l) => {
            const inSL = l.country === 'IN' && isSL(l.type);
            return (
              <RowItem key={l.id} style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 240 }}>
                  <div><b style={{ fontWeight: 500 }}>{l.name}</b> · {leaveLabel(l.type, l.country ?? 'AU')}</div>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {range(l.start, l.end)} · {l.days} working day{l.days === 1 ? '' : 's'}
                    {l.note && ` · “${l.note}”`}
                    {inSL && l.slBalance !== null && l.slBalance !== undefined && ` · SL balance ${l.slBalance}`}
                    {inSL && l.status === 'Pending' && (l.slBalance ?? 0) < l.days && <span style={{ color: 'var(--rT)' }}> · not enough SL</span>}
                  </div>
                  {inSL && l.days >= 2 && (
                    <div style={{ fontSize: 12.5 }}>
                      {l.hasCert ? (
                        <button type="button" className="linkbtn" style={{ color: 'var(--gT)' }} onClick={() => openFile(hrAdminApi.leaveCertPath(l.id))}>Medical certificate</button>
                      ) : (
                        <span style={{ color: 'var(--rT)' }}>No medical certificate</span>
                      )}
                    </div>
                  )}
                  {l.reason && <div style={{ fontSize: 12.5, color: 'var(--rT)' }}>{l.reason}</div>}
                  {l.prevReason && <div style={{ fontSize: 12.5, color: '#b9a8ff' }}>Resubmitted after: {l.prevReason}</div>}
                  {mode?.id === l.id && (
                    <ReasonBox
                      placeholder={mode.action === 'resubmit' ? 'What should the employee change? (they’ll see this)' : 'Reason (the employee will see this)'}
                      confirmLabel={mode.action === 'decline' ? 'Decline' : mode.action === 'resubmit' ? 'Ask to resubmit' : 'Cancel leave'}
                      onCancel={() => setMode(null)}
                      onConfirm={(r) => decide(l, mode.action, r)}
                    />
                  )}
                </div>
                <Chip tone={LEAVE_TONE[l.status] ?? 'ns'}>{l.status}</Chip>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {l.status === 'Pending' && (
                    <>
                      <button
                        type="button"
                        className="btn bp sm"
                        onClick={() =>
                          inSL && l.days >= 2 && !l.hasCert
                            ? ask('This sick leave has no medical certificate. Approve anyway?', () => decide(l, 'approve'), { label: 'Approve' })
                            : decide(l, 'approve')
                        }
                      >
                        Approve
                      </button>
                      <button type="button" className="btn bg sm" onClick={() => setMode({ id: l.id, action: 'resubmit' })}>Ask to resubmit…</button>
                      <button type="button" className="btn bg sm" onClick={() => setMode({ id: l.id, action: 'decline' })}>Decline…</button>
                    </>
                  )}
                  {l.status === 'Approved' && <button type="button" className="btn bg sm" onClick={() => setMode({ id: l.id, action: 'cancel' })}>Cancel leave…</button>}
                  {['Approved', 'Declined', 'Resubmit requested', 'Cancelled by HR'].includes(l.status) && (
                    <button type="button" className="btn bg sm" onClick={() => decide(l, 'undo')}>Undo</button>
                  )}
                </div>
              </RowItem>
            );
          })}
        </Rows>
      )}
    </Section>
  );
}

function MonthEditor({ employeeId, people, setEmployeeId }: { employeeId: string; people: Parameters<typeof PersonSelect>[0]['people']; setEmployeeId: (id: string) => void }) {
  const qc = useQueryClient();
  const [ym, setYm] = useState(thisMonth());
  const q = useQuery({ queryKey: ['hr-admin', 'attendance', employeeId, ym], queryFn: () => hrAdminApi.attendance(employeeId, ym) });
  const [draft, setDraft] = useState<{ key: string; codes: Record<string, string>; dirty: boolean } | null>(null);
  const key = `${employeeId}:${ym}:${q.dataUpdatedAt}`;
  const a = q.data;
  const codes = draft?.key === key ? draft.codes : (a?.marks ?? {});
  const dirty = draft?.key === key && draft.dirty;
  const setCode = (d: string, c: string) => setDraft({ key, codes: { ...codes, [d]: c }, dirty: true });
  const person = people.find((p) => p.employeeId === employeeId);
  return (
    <Section
      title="Attendance"
      sub="Mark each day with your attendance codes. Paid days and LOP days flow into payslips."
      right={
        <>
          <button
            type="button"
            className="btn bg sm"
            disabled={!a}
            onClick={() => {
              if (!a) return;
              const next = { ...codes };
              for (const [d, c] of Object.entries(a.auto)) if (!next[d] && c) next[d] = c;
              setDraft({ key, codes: next, dirty: true });
              act(async () => ({ message: 'Filled blank days from the roster, holidays, leave and time clock' }));
            }}
          >
            Fill from roster &amp; time clock
          </button>
          <button
            type="button"
            className="btn bp sm"
            disabled={!dirty}
            onClick={async () => {
              const all = Object.fromEntries(Object.keys(a?.auto ?? {}).map((d) => [d, codes[d] ?? '']));
              if (await act(() => hrAdminApi.saveAttendance(employeeId, ym, all))) {
                setDraft(null);
                qc.invalidateQueries({ queryKey: ['hr-admin'] });
              }
            }}
          >
            Save attendance
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
        <PersonSelect value={employeeId} people={people} onChange={setEmployeeId} />
        <MonthNav ym={ym} onChange={setYm} />
      </div>
      {q.isLoading || !a ? (
        <LoadingBlock />
      ) : q.isError ? (
        <ErrorState onRetry={() => q.refetch()} />
      ) : (
        <Grid2 a={a} codes={codes} setCode={setCode} dirty={dirty} personLabelText={person ? personLabel(person) : ''} employeeId={employeeId} />
      )}
    </Section>
  );
}

function Grid2({ a, codes, setCode, dirty, employeeId }: { a: AdminAttendance; codes: Record<string, string>; setCode: (d: string, c: string) => void; dirty: boolean; personLabelText: string; employeeId: string }) {
  const days = Object.keys(a.auto).sort();
  const lead = days.length ? (dow(days[0]) + 6) % 7 : 0;
  const info = Object.fromEntries(a.attCodes.map((c) => [c.code, c]));
  const effective = Object.fromEntries(days.map((d) => [d, codes[d] || '']));
  const counts: Record<string, number> = {};
  let paid = 0;
  let lop = 0;
  let dp = 0;
  for (const c of Object.values(effective)) {
    if (!c || !info[c]) continue;
    counts[c] = (counts[c] || 0) + 1;
    paid += info[c].pay;
    if (info[c].pay < 1) lop += 1 - info[c].pay;
    if (info[c].pay > 1) dp += info[c].pay - 1;
  }
  const t = today();
  const blank = days.filter((d) => d <= t && (!a.startDate || d >= a.startDate) && !codes[d]).length;
  const marked = Object.keys(a.marks).length > 0;
  return (
    <>
      <p className="muted" style={{ margin: '0 0 10px', fontSize: 13 }}>
        {marked ? 'Saved' : 'Not marked yet. Use “Fill from roster”, then adjust the exceptions.'}
        {dirty && <span style={{ color: 'var(--wT)' }}> · unsaved changes</span>}
        {blank > 0 && ` · ${blank} past day${blank === 1 ? '' : 's'} still blank`}
      </p>
      <div style={{ overflowX: 'auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(92px, 1fr))', gap: 6, minWidth: 680 }}>
          {WEEK.map((w) => <div key={w} className="eyebrow" style={{ textAlign: 'center' }}>{w}</div>)}
          {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
          {days.map((d) => {
            const c = codes[d] || '';
            const log = a.logs[d];
            return (
              <div key={d} style={{ borderRadius: 10, padding: 6, background: 'rgba(var(--w),.03)', border: d === t ? '1.5px solid var(--brand)' : '1px solid rgba(var(--w),.07)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <b className="disp">{Number(d.slice(8))}</b>
                  {log && <span style={{ color: log.complete ? 'var(--gT)' : 'var(--wT)' }} title={`Logged ${msHM(log.workedMs)} · breaks ${msHM(log.breakMs)}`}>{msHM(log.workedMs)}</span>}
                </div>
                <select
                  className="inp"
                  value={c}
                  onChange={(e) => setCode(d, e.target.value)}
                  style={{ width: '100%', marginTop: 4, padding: '4px 6px', fontSize: 12.5, color: c ? toneColor(info[c]?.tone ?? '') : undefined }}
                  aria-label={`Code for ${d}`}
                  title={c ? info[c]?.label : a.auto[d] ? `Suggested: ${a.auto[d]}` : undefined}
                >
                  {/* Unmarked day stays blank until the admin picks a code (the roster
                      suggestion is only in the hover title and "Fill from roster"). */}
                  <option value="" />

                  {a.attCodes.map((x) => <option key={x.code} value={x.code}>{x.code}</option>)}
                </select>
              </div>
            );
          })}
        </div>
      </div>
      {a.flags.map((f, i) => (
        <div key={i} style={{ padding: '10px 12px', borderRadius: 10, marginTop: 10, background: f.tone === 'red' ? 'rgba(255,90,110,.1)' : 'rgba(255,178,74,.1)', color: f.tone === 'red' ? 'var(--rT)' : 'var(--wT)', fontSize: 13.5 }}>
          {f.text}
        </div>
      ))}
      <Grid min={150} style={{ marginTop: 14 }}>
        <Stat title="Paid days" value={paid} />
        <Stat title="LOP days" value={lop} tone={lop ? 'red' : undefined} />
        <Stat title="Double pay days" value={dp} />
        {a.balances.kind === 'IN' && <Stat title="LB" value={a.balances.sl.bal} meta="Sick leave balance" />}
        {a.balances.kind === 'AU' && <Stat title="Annual leave" value={`${a.balances.al.available.toFixed(1)} h`} meta={`Personal ${a.balances.pl.available.toFixed(1)} h`} />}
      </Grid>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
        {Object.entries(counts).map(([k, v]) => <Chip key={k}>{k} × {v}</Chip>)}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>{a.attCodes.map((c) => `${c.code} ${c.label}`).join(' · ')}</p>
      {a.country === 'IN' && a.balances.kind === 'IN' && <CompOff a={a} employeeId={employeeId} />}
    </>
  );
}

function CompOff({ a, employeeId }: { a: AdminAttendance; employeeId: string }) {
  const qc = useQueryClient();
  const b = a.balances.kind === 'IN' ? a.balances : null;
  const [date, setDate] = useState(today());
  const [days, setDays] = useState('1');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (!b) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <Grid min={200}>
        <Stat title="Planned leave (PL)" value={`${b.pl.bal} days`} meta={b.pl.note} />
        <Stat title="Sick leave (SL)" value={`${b.sl.bal} days`} meta="1 each month · lapses 31 March" />
        <Stat title="Comp off (CO)" value={`${b.co.bal} days`} meta={`${b.co.earned} earned · ${b.co.used} used${b.co.over ? ` · ${b.co.over} over balance` : ''}`} />
      </Grid>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 12 }}>
        <Field label="Date worked"><input className="inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Days">
          <select className="inp" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1">1</option>
            <option value="0.5">0.5</option>
          </select>
        </Field>
        <Field label="Reason" style={{ flex: 1, minWidth: 200 }}><input className="inp" maxLength={120} placeholder="For example, worked on Diwali" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <button
          type="button"
          className="btn bp"
          onClick={async () => {
            setErr(null);
            if (!date) return setErr('Pick the date worked');
            if (await act(() => hrAdminApi.addCompOff(employeeId, { date, days: Number(days), reason }))) {
              setReason('');
              qc.invalidateQueries({ queryKey: ['hr-admin', 'attendance'] });
            }
          }}
        >
          Add comp off
        </button>
      </div>
      <Err>{err}</Err>
      <Rows>
        {a.compOff.map((c) => (
          <RowItem key={c.id}>
            <span style={{ flex: 1 }}>{short(c.date, true)} · {c.days} day{c.days === 1 ? '' : 's'}{c.reason ? ` · ${c.reason}` : ''}</span>
            <button type="button" className="btn bg sm" onClick={async () => (await act(() => hrAdminApi.removeCompOff(c.id))) && qc.invalidateQueries({ queryKey: ['hr-admin', 'attendance'] })}>Remove</button>
          </RowItem>
        ))}
      </Rows>
    </div>
  );
}
