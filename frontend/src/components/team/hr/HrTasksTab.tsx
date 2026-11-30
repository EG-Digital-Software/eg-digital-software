import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrAdminApi, type AdminTask } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Err, Field, Row2, RowItem, Rows, Section, Segs, act, useConfirm } from '@/components/hr/ui';
import { addDays, dueText, short, today } from '@/lib/hrFormat';
import { PersonSelect, usePeople } from './shared';

type F = 'open' | 'overdue' | 'done' | 'all';

export function HrTasksTab({ openPerson }: { openPerson: (id: string) => void }) {
  const qc = useQueryClient();
  const people = usePeople();
  const q = useQuery({ queryKey: ['hr-admin', 'tasks'], queryFn: hrAdminApi.tasks });
  const { ask, el } = useConfirm();
  const blank = { employeeId: '', title: '', due: addDays(today(), 3), priority: 'Normal', note: '' };
  const [v, setV] = useState(blank);
  const [edit, setEdit] = useState<AdminTask | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState<F>('open');
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-admin', 'tasks'] });
  const list = people.data ?? [];
  const t = today();
  const tasks = q.data ?? [];
  const shown = tasks
    .filter((x) => (f === 'open' ? !x.doneAt : f === 'overdue' ? !x.doneAt && !!x.due && x.due < t : f === 'done' ? !!x.doneAt : true))
    .sort((a, b) => Number(!!a.doneAt) - Number(!!b.doneAt) || (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const save = async () => {
    setErr(null);
    if (!edit && !v.employeeId) return setErr('Choose who to assign it to.');
    if (!v.title.trim()) return setErr('Add a task title.');
    if (await act(() => (edit ? hrAdminApi.updateTask(edit.id, v) : hrAdminApi.addTask(v)))) {
      setV(blank);
      setEdit(null);
      refresh();
    }
  };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(340px, 100%), 1fr))', gap: 14, alignItems: 'start' }}>
      {el}
      <Section title={edit ? 'Edit task' : 'Assign a task'} sub="Employees see these on their Home page and tick them off when done.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {!edit && <PersonSelect label="Assign to" value={v.employeeId} people={list} onChange={(id) => setV({ ...v, employeeId: id })} allOption={`Everyone (${list.filter((p) => p.account.isActive).length})`} />}
          <Field label="Task"><input className="inp" maxLength={120} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="For example, upload your passport" /></Field>
          <Row2>
            <Field label="Due date"><input className="inp" type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} /></Field>
            <Field label="Priority">
              <select className="inp" value={v.priority} onChange={(e) => setV({ ...v, priority: e.target.value })}>
                {['Normal', 'High', 'Low'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
          </Row2>
          <Field label="Details (optional)"><textarea className="inp" maxLength={300} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} style={{ minHeight: 60 }} /></Field>
          <Err>{err}</Err>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn bp" onClick={save}>{edit ? 'Save task' : 'Assign task'}</button>
            {edit && <button type="button" className="btn bg" onClick={() => { setEdit(null); setV(blank); }}>Cancel</button>}
          </div>
        </div>
      </Section>
      <Section
        title="HR tasks"
        sub={`${tasks.filter((x) => !x.doneAt).length} open · ${tasks.filter((x) => !x.doneAt && x.due && x.due < t).length} overdue · ${tasks.filter((x) => x.doneAt).length} done`}
        right={<Segs<F> value={f} onChange={setF} options={[{ value: 'open', label: 'Open' }, { value: 'overdue', label: 'Overdue' }, { value: 'done', label: 'Done' }, { value: 'all', label: 'All' }]} />}
      >
        {q.isLoading ? (
          <LoadingBlock />
        ) : q.isError ? (
          <ErrorState onRetry={() => q.refetch()} />
        ) : shown.length === 0 ? (
          <Empty>Nothing here.</Empty>
        ) : (
          <Rows>
            {shown.map((x) => {
              const d = dueText(x.due, !!x.doneAt);
              return (
                <RowItem key={x.id} style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <div>
                      <b style={{ fontWeight: 500 }}>{x.title}</b> ·{' '}
                      <button type="button" className="linkbtn" style={{ color: 'var(--gT)' }} onClick={() => openPerson(x.employeeId)}>{x.name}</button>
                    </div>
                    <div className="muted" style={{ fontSize: 12.5 }}>
                      <span style={{ color: d.tone === 'red' ? 'var(--rT)' : d.tone === 'warn' ? 'var(--wT)' : undefined }}>{d.text}</span>
                      {x.note && ` · ${x.note}`}
                    </div>
                  </div>
                  {x.priority === 'High' && <Chip tone="red">High</Chip>}
                  {x.priority === 'Low' && <Chip>Low</Chip>}
                  {x.doneAt ? <Chip tone="ok">Done {short(x.doneAt.slice(0, 10))}</Chip> : <Chip tone="warn">Open</Chip>}
                  <button type="button" className="btn bg sm" onClick={() => { setEdit(x); setV({ employeeId: x.employeeId, title: x.title, due: x.due ?? '', priority: x.priority, note: x.note ?? '' }); }}>Edit</button>
                  <button type="button" className="btn bg sm" onClick={() => ask('Remove this task?', async () => (await act(() => hrAdminApi.removeTask(x.id))) && refresh(), { label: 'Remove' })}>Remove</button>
                </RowItem>
              );
            })}
          </Rows>
        )}
      </Section>
    </div>
  );
}
