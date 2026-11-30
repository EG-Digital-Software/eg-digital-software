import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi, type Goal, type PerfMetrics, type Review } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Bar, Chip, Empty, Grid, MonthNav, PageHead, RowItem, Rows, Section, Stat, act } from '@/components/hr/ui';
import { RATINGS, short, thisMonth } from '@/lib/hrFormat';

export function MetricTiles({ m }: { m: PerfMetrics }) {
  const tone = (v: number | null, good: number) => (v === null ? 'faint' : v >= good ? 'ok' : 'warn');
  const pct = (v: number | null) => (v === null ? '–' : `${v}%`);
  return (
    <Grid min={200}>
      <Stat title="Attendance" value={pct(m.attendance.rate)} tone={tone(m.attendance.rate, 95)} meta={`${m.attendance.workDays} working days · ${m.attendance.lop} LOP${m.attendance.ncns ? ` · ${m.attendance.ncns} NCNS` : ''}`} />
      <Stat title="Full days logged" value={pct(m.fullDays.rate)} tone={tone(m.fullDays.rate, 90)} meta={`${m.fullDays.full} of ${m.fullDays.logs} days logged${m.fullDays.halfDays ? ` · ${m.fullDays.halfDays} half days` : ''}`} />
      <Stat title="On-time logins" value={pct(m.punctuality.rate)} tone={tone(m.punctuality.rate, 90)} meta={`${m.punctuality.onTime} of ${m.punctuality.logs} logins within 15 min of start`} />
      <Stat title="Tasks on time" value={pct(m.tasks.rate)} tone={tone(m.tasks.rate, 90)} meta={`${m.tasks.onTime} of ${m.tasks.due} tasks due this month`} />
    </Grid>
  );
}

export const Stars = ({ n }: { n: number }) => (
  <span style={{ color: 'var(--wT)', letterSpacing: 2 }} aria-label={`${n} of 5`}>
    {'★'.repeat(n)}
    <span style={{ opacity: 0.3 }}>{'★'.repeat(5 - n)}</span>
  </span>
);

export default function HrPerformancePage() {
  const [ym, setYm] = useState(thisMonth());
  const q = useQuery({ queryKey: ['hr', 'performance', ym], queryFn: () => hrApi.performance(ym) });
  return (
    <div className="ec-page">
      <PageHead eyebrow="Your progress" title="Performance" sub="Your attendance, logins and tasks, plus goals and reviews from HR." right={<MonthNav ym={ym} onChange={setYm} />} />
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.isError || !q.data ? (
        <ErrorState onRetry={() => q.refetch()} />
      ) : (
        <>
          <MetricTiles m={q.data.metrics} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 14 }}>
            <Section title="My goals" sub="Update your progress as you go">
              {q.data.goals.length === 0 ? <Empty>No goals set yet. HR will add your goals here.</Empty> : <Rows>{q.data.goals.map((g) => <GoalRow key={g.id} g={g} />)}</Rows>}
            </Section>
            <Section title="Reviews" sub="Feedback from Eloma Group HR">
              {q.data.reviews.length === 0 ? <Empty>No reviews yet.</Empty> : <Rows>{q.data.reviews.map((r) => <ReviewRow key={r.id} r={r} />)}</Rows>}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}

function GoalRow({ g }: { g: Goal }) {
  const qc = useQueryClient();
  const [p, setP] = useState(g.progress);
  const [note, setNote] = useState(g.progressNote ?? '');
  return (
    <RowItem style={{ flexDirection: 'column', alignItems: 'stretch' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <b style={{ fontWeight: 500 }}>{g.title}</b>
        <span style={{ color: g.progress >= 100 ? 'var(--gT)' : undefined }}>{g.progress}%</span>
      </div>
      <div className="muted" style={{ fontSize: 12.5 }}>
        {[g.target && `Target: ${g.target}`, g.due && `Due ${short(g.due, true)}`].filter(Boolean).join(' · ')}
      </div>
      <Bar pct={g.progress} />
      {g.progressNote && <div className="muted" style={{ fontSize: 12.5 }}>“{g.progressNote}”{g.progressAt && ` · ${short(g.progressAt.slice(0, 10))}`}</div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <input type="range" min={0} max={100} step={10} value={p} onChange={(e) => setP(Number(e.target.value))} aria-label="Progress" style={{ flex: '1 1 140px' }} />
        <span style={{ width: 42 }}>{p}%</span>
        <input className="inp" style={{ flex: '2 1 200px' }} maxLength={200} placeholder="Progress note" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="button" className="btn bg sm" onClick={async () => (await act(() => hrApi.updateGoal(g.id, { progress: p, note }))) && qc.invalidateQueries({ queryKey: ['hr', 'performance'] })}>
          Update
        </button>
      </div>
    </RowItem>
  );
}

function ReviewRow({ r }: { r: Review }) {
  const qc = useQueryClient();
  return (
    <RowItem style={{ flexDirection: 'column', alignItems: 'stretch' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <b style={{ fontWeight: 500 }}>{r.period}</b>
        <span><Stars n={r.rating} /> <span className="muted" style={{ fontSize: 12.5 }}>{RATINGS[r.rating]}</span></span>
      </div>
      <div className="muted" style={{ fontSize: 12.5 }}>Reviewed {short(r.createdAt.slice(0, 10), true)}{r.by ? ` by ${r.by}` : ''}</div>
      {r.strengths && <div style={{ fontSize: 13.5 }}><span className="muted">Strengths: </span>{r.strengths}</div>}
      {r.improve && <div style={{ fontSize: 13.5 }}><span className="muted">To work on: </span>{r.improve}</div>}
      <div>
        {r.acknowledgedAt ? (
          <Chip tone="ok">Acknowledged {short(r.acknowledgedAt.slice(0, 10))}</Chip>
        ) : (
          <button type="button" className="btn bp sm" onClick={async () => (await act(() => hrApi.ackReview(r.id))) && qc.invalidateQueries({ queryKey: ['hr', 'performance'] })}>
            Acknowledge review
          </button>
        )}
      </div>
    </RowItem>
  );
}
