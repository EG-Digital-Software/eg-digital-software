import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Coffee, LogIn, LogOut } from 'lucide-react';
import { hrApi, type HrHome, type HrTaskItem } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Grid, PageHead, RowItem, Rows, Section, Stat, act, useConfirm } from '@/components/hr/ui';
import { diffDays, dueText, greeting, hms, money, msHM, nice, short, STATUS_TONE, t12, timeIn, today, weekdayShort } from '@/lib/hrFormat';

export default function HrHomePage() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['hr', 'me'], queryFn: hrApi.me });
  const q = useQuery({ queryKey: ['hr', 'home'], queryFn: hrApi.home });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['hr', 'home'] });
    qc.invalidateQueries({ queryKey: ['hr', 'attendance'] });
  };

  if (q.isLoading || me.isLoading) return <div className="ec-page"><LoadingBlock /></div>;
  if (q.isError || !q.data || !me.data) return <div className="ec-page"><ErrorState onRetry={() => q.refetch()} /></div>;
  const h = q.data;
  const m = me.data;
  const first = (m.preferred || m.name).split(/\s+/)[0];

  return (
    <div className="ec-page">
      <PageHead
        eyebrow={`Eloma Group · Employee${m.empId ? ` · ID ${m.empId}` : ''}`}
        title={`${greeting()}, ${first}`}
        right={<Chip tone={STATUS_TONE[m.status] ?? 'ns'}>{m.status}</Chip>}
      />
      <Summary h={h} />
      <Grid min={240}>
        <ClockCard h={h} onChange={refresh} />
        <NextShift h={h} />
        <Payday h={h} country={m.country} />
      </Grid>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 14 }}>
        <Section title="This week’s roster" sub={h.country === 'AU' ? 'Melbourne office' : `Times in your local time`} right={<Link className="btn bg sm" to="/employee/attendance">Full roster</Link>}>
          <Rows>
            {h.week.map((d) => (
              <RowItem key={d.date} style={d.date === today() ? { background: 'rgba(45,185,138,.06)', borderRadius: 8, paddingInline: 8 } : undefined}>
                <div style={{ width: 54, textAlign: 'center' }}>
                  <div className="disp" style={{ fontWeight: 600 }}>{Number(d.date.slice(8))}</div>
                  <div className="muted" style={{ fontSize: 11 }}>{weekdayShort(d.date)}</div>
                </div>
                <div style={{ flex: 1 }}>
                  {d.holiday ? <Chip tone="warn">{d.holiday}</Chip> : d.leave ? <Chip>{d.leave}{d.leaveStatus === 'Pending' ? ' · pending' : ''}</Chip> : d.off ? <span className="muted">Day off</span> : (
                    <span>
                      {t12(d.start!)} – {t12(d.end!)} <span className="muted" style={{ fontSize: 12 }}>· {d.location}</span>
                    </span>
                  )}
                </div>
                <span className="muted" style={{ fontSize: 12.5 }}>{d.hours ? `${d.hours.toFixed(1)} h` : ''}</span>
              </RowItem>
            ))}
          </Rows>
        </Section>
        <Holidays h={h} />
      </div>
      <TasksCard tasks={h.tasks} onChange={refresh} />
      <Section title="Announcements" sub="From Eloma Group">
        {h.announcements.length === 0 ? (
          <Empty>No announcements right now.</Empty>
        ) : (
          <Rows>
            {h.announcements.map((a) => (
              <RowItem key={a.id} style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ fontWeight: 600 }}>{a.title}</b>
                  <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>{short(a.at.slice(0, 10))}</span>
              </RowItem>
            ))}
          </Rows>
        )}
      </Section>
    </div>
  );
}

function Summary({ h }: { h: HrHome }) {
  const s = h.summary;
  return (
    <Section style={{ boxShadow: 'inset 4px 0 0 var(--brand)' }}>
      <div className="eyebrow">Your week</div>
      <p style={{ margin: '6px 0 0', lineHeight: 1.6 }}>
        {s.pendingLeave ? `${s.pendingLeave} leave request${s.pendingLeave === 1 ? ' is' : 's are'} waiting for approval.` : 'No leave requests are waiting.'}{' '}
        {s.policiesWaiting ? (
          <Link to="/employee/policies" style={{ color: 'var(--gT)' }}>
            {s.policiesWaiting} polic{s.policiesWaiting === 1 ? 'y needs' : 'ies need'} your acknowledgement.
          </Link>
        ) : (
          'All policies acknowledged.'
        )}{' '}
        {s.onboardingProgress < 100 && (
          <Link to="/employee/onboarding" style={{ color: 'var(--gT)' }}>
            Your onboarding is {s.onboardingProgress}% done.
          </Link>
        )}{' '}
        {s.failedChecks.length > 0 && (
          <Link to="/employee/onboarding" style={{ color: 'var(--rT)' }}>
            {s.failedChecks.length} verification{s.failedChecks.length === 1 ? '' : 's'} failed.
          </Link>
        )}{' '}
        {s.overdueDocs.length > 0 && (
          <span style={{ color: 'var(--rT)' }}>
            {s.overdueDocs.map((d) => d.title).join(' and ')} {s.overdueDocs.length === 1 ? 'is' : 'are'} overdue.
          </span>
        )}{' '}
        {s.openTasks > 0 && `You have ${s.openTasks} task${s.openTasks === 1 ? '' : 's'} from HR.`}
      </p>
    </Section>
  );
}

function ClockCard({ h, onChange }: { h: HrHome; onChange: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const { ask, el } = useConfirm();
  useEffect(() => {
    if (!h.clock) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [h.clock]);
  const c = h.clock;
  const breakMs = c ? c.breakMs + (c.breakAt ? now - new Date(c.breakAt).getTime() : 0) : 0;
  const elapsed = c ? now - new Date(c.inAt).getTime() - breakMs : 0;
  const isIN = h.country === 'IN';
  const target = isIN ? 9 * 3600e3 : 7.6 * 3600e3;
  const run = async (a: 'in' | 'out' | 'break-start' | 'break-end') => {
    setBusy(true);
    await act(() => hrApi.clock(a));
    setBusy(false);
    onChange();
  };
  const out = () => {
    if (isIN && elapsed < 9 * 3600e3) {
      ask('Clock out now?', () => run('out'), {
        description: `You’ve logged ${msHM(elapsed)} (breaks ${msHM(breakMs)}). Less than 9 hours logged counts as a half day (HD).`,
        label: 'Clock out anyway',
      });
    } else run('out');
  };
  return (
    <div className="glass card" style={{ padding: 18 }}>
      {el}
      <div className="eyebrow">Time clock</div>
      <div className="disp stat" style={{ fontSize: 28, fontWeight: 600, marginTop: 6, fontVariantNumeric: 'tabular-nums' }}>{hms(elapsed)}</div>
      <div style={{ height: 6, borderRadius: 999, background: 'rgba(var(--w),.08)', margin: '8px 0', overflow: 'hidden' }}>
        <div style={{ width: `${Math.min(100, (elapsed / target) * 100)}%`, height: '100%', background: 'var(--brand)' }} />
      </div>
      <div className="muted" style={{ fontSize: 12.5 }}>
        {!c ? (h.todayLog ? `Logged ${msHM(new Date(h.todayLog.outAt).getTime() - new Date(h.todayLog.inAt).getTime() - h.todayLog.breakMs)} today` : 'Not clocked in') : c.breakAt ? 'On a break' : `Clocked in at ${timeIn(c.inAt, h.tz)}`}
      </div>
      {c && isIN && (
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
          Logged {msHM(elapsed)} of 9h · breaks {msHM(breakMs)}
          {breakMs > 3600e3 && <span style={{ color: 'var(--wT)' }}> (over 1 hour)</span>}
          <br />
          {elapsed >= 9 * 3600e3 ? 'Full day logged' : `${msHM(9 * 3600e3 - elapsed)} more to log for a full day`}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        {c ? (
          <button type="button" className="btn bp" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={out}>
            <LogOut size={15} /> Clock out
          </button>
        ) : (
          <button type="button" className="btn bp" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={() => run('in')}>
            <LogIn size={15} /> Clock in
          </button>
        )}
        <button type="button" className="btn bg" disabled={!c || busy} onClick={() => run(c?.breakAt ? 'break-end' : 'break-start')}>
          <Coffee size={15} /> {c?.breakAt ? 'End break' : 'Start break'}
        </button>
      </div>
    </div>
  );
}

function NextShift({ h }: { h: HrHome }) {
  const s = h.nextShift;
  const t = today();
  const label = !s ? '–' : s.date === t ? 'Today' : diffDays(t, s.date) === 1 ? 'Tomorrow' : nice(s.date).split(',')[0];
  return <Stat title="Next shift" value={label} meta={s ? `${t12(s.start!)} – ${t12(s.end!)} · ${s.location}` : 'No shifts in the next 3 weeks'} />;
}

function Payday({ h, country }: { h: HrHome; country: string }) {
  const p = h.payday;
  const t = today();
  const days = p.next ? diffDays(t, p.next) : null;
  return (
    <Stat
      title="Next payday"
      tone="ok"
      value={!p.next ? '–' : days === 0 ? 'Today' : nice(p.next).replace(/ \d{4}$/, '')}
      meta={[days !== null && days > 0 ? `In ${days} day${days === 1 ? '' : 's'}` : null, p.last ? `last paid ${money(p.last.net, p.last.currency, country)}` : 'first pay'].filter(Boolean).join(' · ')}
    />
  );
}

function Holidays({ h }: { h: HrHome }) {
  const [all, setAll] = useState(false);
  const up = h.holidays;
  const next = up[0];
  const rest = all ? up.slice(1) : up.slice(1, 6);
  return (
    <Section title={h.holidayConfig.title} sub={h.holidayConfig.sub}>
      {!next ? (
        <Empty>No calendar yet. Ask HR to add your local holidays.</Empty>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: 12, borderRadius: 12, background: 'rgba(var(--w),.04)', marginBottom: 8 }}>
            <div>
              <div className="eyebrow">Next holiday</div>
              <b style={{ fontWeight: 500 }}>{next.name}</b>
              <div className="muted" style={{ fontSize: 13 }}>{nice(next.date)}</div>
            </div>
            <div className="disp" style={{ alignSelf: 'center', fontWeight: 600 }}>{diffDays(today(), next.date)} days away</div>
          </div>
          <Rows>
            {rest.map((x) => (
              <RowItem key={x.date + x.name}>
                <span style={{ flex: 1 }}>
                  {x.name} {x.substitute && <Chip>substitute</Chip>}
                </span>
                <span className="muted" style={{ fontSize: 12.5 }}>{nice(x.date)}</span>
              </RowItem>
            ))}
          </Rows>
          {up.length > 6 && (
            <button type="button" className="linkbtn" style={{ marginTop: 8, color: 'var(--gT)' }} onClick={() => setAll((v) => !v)}>
              {all ? 'Show fewer' : `Show all ${up.length} upcoming`}
            </button>
          )}
          <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>
            {h.country === 'AU'
              ? `The office is closed on these days. You’re not rostered on public holidays unless your manager has agreed otherwise. Source: ${h.holidayConfig.src}.`
              : `You aren’t rostered on these days. Source: ${h.holidayConfig.src}.`}
          </p>
        </>
      )}
    </Section>
  );
}

function TasksCard({ tasks, onChange }: { tasks: HrTaskItem[]; onChange: () => void }) {
  const [showDone, setShowDone] = useState(false);
  const open = tasks.filter((t) => !t.doneAt).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const done = tasks.filter((t) => t.doneAt);
  const item = (t: HrTaskItem) => {
    const d = dueText(t.due, !!t.doneAt);
    return (
      <RowItem key={t.id} style={{ alignItems: 'flex-start' }}>
        <button
          type="button"
          aria-label={t.doneAt ? 'Reopen task' : 'Mark task done'}
          onClick={async () => {
            await act(() => hrApi.toggleTask(t.id));
            onChange();
          }}
          style={{ width: 22, height: 22, borderRadius: 6, border: '1.5px solid rgba(var(--w),.3)', background: t.doneAt ? 'var(--brand)' : 'transparent', color: '#fff', display: 'grid', placeItems: 'center', cursor: 'pointer', flex: 'none', marginTop: 2 }}
        >
          {t.doneAt && <Check size={14} />}
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ textDecoration: t.doneAt ? 'line-through' : undefined }}>{t.title}</div>
          {t.note && <div className="muted" style={{ fontSize: 12.5 }}>{t.note}</div>}
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            <span style={{ color: d.tone === 'red' ? 'var(--rT)' : d.tone === 'warn' ? 'var(--wT)' : undefined }}>{d.text}</span>
            {t.assignedAt && ` · Assigned by HR · ${short(t.assignedAt.slice(0, 10))}`}
            {t.doneAt && ` · Done ${short(t.doneAt.slice(0, 10))}`}
          </div>
        </div>
        {t.priority === 'High' && <Chip tone="red">High</Chip>}
        {t.priority === 'Low' && <Chip>Low</Chip>}
      </RowItem>
    );
  };
  return (
    <Section title="My tasks" sub="Assigned to you by Eloma Group HR" right={<Chip tone={open.length ? 'warn' : 'ok'}>{open.length ? `${open.length} open` : 'All done'}</Chip>}>
      {open.length === 0 ? <Empty>{done.length ? 'You’ve finished all your tasks.' : 'No tasks assigned to you right now.'}</Empty> : <Rows>{open.map(item)}</Rows>}
      {done.length > 0 && (
        <>
          <button type="button" className="linkbtn" style={{ marginTop: 10, color: 'var(--gT)' }} onClick={() => setShowDone((v) => !v)}>
            {showDone ? 'Hide completed' : `Completed (${done.length})`}
          </button>
          {showDone && <Rows>{done.map(item)}</Rows>}
        </>
      )}
    </Section>
  );
}
