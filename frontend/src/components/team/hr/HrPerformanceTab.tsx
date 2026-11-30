import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrAdminApi, type Goal, type Review } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Bar, Chip, Empty, Err, Field, MonthNav, Row2, RowItem, Rows, Section, act, useConfirm } from '@/components/hr/ui';
import { MetricTiles, Stars } from '@/pages/employee/hr/PerformancePage';
import { addDays, monthLabel, RATINGS, short, thisMonth, today } from '@/lib/hrFormat';
import { PersonSelect, usePeople } from './shared';

export function HrPerformanceTab() {
  const people = usePeople();
  const [picked, setPicked] = useState('');
  const [ym, setYm] = useState(thisMonth());
  const list = people.data ?? [];
  const id = picked || list[0]?.employeeId || '';
  if (people.isLoading) return <LoadingBlock />;
  if (!list.length) return <Section><Empty>No team members yet.</Empty></Section>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Section title="Performance" sub="Attendance, logins and task metrics, plus goals and reviews for each employee." right={<MonthNav ym={ym} onChange={setYm} />}>
        <PersonSelect value={id} people={list} onChange={setPicked} />
      </Section>
      <Body key={id} employeeId={id} ym={ym} />
    </div>
  );
}

function Body({ employeeId, ym }: { employeeId: string; ym: string }) {
  const q = useQuery({ queryKey: ['hr-admin', 'performance', employeeId, ym], queryFn: () => hrAdminApi.performance(employeeId, ym) });
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  return (
    <>
      <MetricTiles m={q.data.metrics} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: 14 }}>
        <Goals employeeId={employeeId} goals={q.data.goals} />
        <Reviews employeeId={employeeId} reviews={q.data.reviews} ym={ym} />
      </div>
    </>
  );
}

function Goals({ employeeId, goals }: { employeeId: string; goals: Goal[] }) {
  const qc = useQueryClient();
  const { ask, el } = useConfirm();
  const [edit, setEdit] = useState<Goal | null>(null);
  const [v, setV] = useState({ title: '', target: '', due: addDays(today(), 90) });
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-admin', 'performance'] });
  const startEdit = (g: Goal) => {
    setEdit(g);
    setV({ title: g.title, target: g.target ?? '', due: g.due ?? '' });
  };
  const save = async () => {
    setErr(null);
    if (!v.title.trim()) return setErr('Add a goal title.');
    if (await act(() => (edit ? hrAdminApi.updateGoal(edit.id, v) : hrAdminApi.addGoal(employeeId, v)))) {
      setEdit(null);
      setV({ title: '', target: '', due: addDays(today(), 90) });
      refresh();
    }
  };
  return (
    <Section title="Goals" sub="The employee reports progress on each goal">
      {el}
      {goals.length === 0 ? (
        <Empty>No goals yet.</Empty>
      ) : (
        <Rows>
          {goals.map((g) => (
            <RowItem key={g.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <b style={{ fontWeight: 500 }}>{g.title}</b>
                <span>{g.progress}%</span>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>{[g.target && `Target: ${g.target}`, g.due && `Due ${short(g.due, true)}`].filter(Boolean).join(' · ')}</div>
              <Bar pct={g.progress} />
              {g.progressNote && <div className="muted" style={{ fontSize: 12.5 }}>“{g.progressNote}”{g.progressAt && ` · ${short(g.progressAt.slice(0, 10))}`}</div>}
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" className="btn bg sm" onClick={() => startEdit(g)}>Edit</button>
                <button type="button" className="btn bg sm" onClick={() => ask('Remove this goal?', async () => (await act(() => hrAdminApi.removeGoal(g.id))) && refresh(), { label: 'Remove' })}>Remove</button>
              </div>
            </RowItem>
          ))}
        </Rows>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
        <b style={{ fontWeight: 500 }}>{edit ? 'Edit goal' : 'New goal'}</b>
        <Field label="Goal"><input className="inp" maxLength={120} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
        <Row2>
          <Field label="Target (optional)"><input className="inp" maxLength={80} value={v.target} onChange={(e) => setV({ ...v, target: e.target.value })} /></Field>
          <Field label="Due"><input className="inp" type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} /></Field>
        </Row2>
        <Err>{err}</Err>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn bp" onClick={save}>{edit ? 'Save goal' : 'Add goal'}</button>
          {edit && <button type="button" className="btn bg" onClick={() => { setEdit(null); setV({ title: '', target: '', due: addDays(today(), 90) }); }}>Cancel</button>}
        </div>
      </div>
    </Section>
  );
}

function Reviews({ employeeId, reviews, ym }: { employeeId: string; reviews: Review[]; ym: string }) {
  const qc = useQueryClient();
  const { ask, el } = useConfirm();
  const blank = { period: `${monthLabel(ym)} review`, rating: '3', strengths: '', improve: '' };
  const [edit, setEdit] = useState<Review | null>(null);
  const [v, setV] = useState(blank);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-admin', 'performance'] });
  const save = async () => {
    setErr(null);
    if (!v.strengths.trim() && !v.improve.trim()) return setErr('Add strengths or areas to work on.');
    if (await act(() => (edit ? hrAdminApi.updateReview(edit.id, v) : hrAdminApi.addReview(employeeId, v)))) {
      setEdit(null);
      setV(blank);
      refresh();
    }
  };
  return (
    <Section title="Reviews" sub="Shared with the employee, who acknowledges them">
      {el}
      {reviews.length === 0 ? (
        <Empty>No reviews yet.</Empty>
      ) : (
        <Rows>
          {reviews.map((r) => (
            <RowItem key={r.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <b style={{ fontWeight: 500 }}>{r.period}</b>
                <span><Stars n={r.rating} /> <span className="muted" style={{ fontSize: 12.5 }}>{RATINGS[r.rating]}</span></span>
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>Reviewed {short(r.createdAt.slice(0, 10), true)}{r.by ? ` by ${r.by}` : ''}</div>
              {r.strengths && <div style={{ fontSize: 13.5 }}><span className="muted">Strengths: </span>{r.strengths}</div>}
              {r.improve && <div style={{ fontSize: 13.5 }}><span className="muted">To work on: </span>{r.improve}</div>}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                {r.acknowledgedAt ? <Chip tone="ok">Acknowledged {short(r.acknowledgedAt.slice(0, 10))}</Chip> : <Chip tone="warn">Not acknowledged yet</Chip>}
                <button type="button" className="btn bg sm" onClick={() => { setEdit(r); setV({ period: r.period, rating: String(r.rating), strengths: r.strengths ?? '', improve: r.improve ?? '' }); }}>Edit</button>
                <button type="button" className="btn bg sm" onClick={() => ask('Remove this review?', async () => (await act(() => hrAdminApi.removeReview(r.id))) && refresh(), { label: 'Remove' })}>Remove</button>
              </div>
            </RowItem>
          ))}
        </Rows>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
        <b style={{ fontWeight: 500 }}>{edit ? 'Edit review' : 'Share a review'}</b>
        <Row2>
          <Field label="Review period"><input className="inp" maxLength={60} value={v.period} onChange={(e) => setV({ ...v, period: e.target.value })} /></Field>
          <Field label="Rating">
            <select className="inp" value={v.rating} onChange={(e) => setV({ ...v, rating: e.target.value })}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} · {RATINGS[n]}</option>)}
            </select>
          </Field>
        </Row2>
        <Field label="Strengths"><textarea className="inp" maxLength={500} value={v.strengths} onChange={(e) => setV({ ...v, strengths: e.target.value })} style={{ minHeight: 70 }} /></Field>
        <Field label="To work on"><textarea className="inp" maxLength={500} value={v.improve} onChange={(e) => setV({ ...v, improve: e.target.value })} style={{ minHeight: 70 }} /></Field>
        <Err>{err}</Err>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn bp" onClick={save}>{edit ? 'Save review' : 'Share review'}</button>
          {edit && <button type="button" className="btn bg" onClick={() => { setEdit(null); setV(blank); }}>Cancel</button>}
        </div>
      </div>
    </Section>
  );
}
