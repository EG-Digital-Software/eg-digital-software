import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrAdminApi } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Bar, Empty, Err, Field, Grid, RowItem, Rows, Section, Stat, act, useConfirm } from '@/components/hr/ui';
import { greeting, short } from '@/lib/hrFormat';

export function HrDashboardTab({ go }: { go: (tab: string, employeeId?: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr-admin', 'dashboard'], queryFn: hrAdminApi.dashboard });
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const { ask, el } = useConfirm();
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const { stats: s, attention, progress, announcements } = q.data;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {el}
      <Section
        style={{ boxShadow: 'inset 4px 0 0 var(--brand)' }}
        title={`${greeting()}`}
        sub="Onboarding, verification and recruitment across your team."
        right={
          <>
            <button type="button" className="btn bg sm" onClick={() => go('hr-letters')}>Prepare a letter</button>
            <button type="button" className="btn bp sm" onClick={() => go('hr-verify')}>Review verifications</button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          {s.starters === 0 ? (
            'No team members yet. Approved team members appear here automatically.'
          ) : (
            <>
              {s.waiting ? `${s.waiting} item${s.waiting === 1 ? ' is' : 's are'} waiting for your check` : 'Nothing is waiting for your check'}, {s.failed} failed check{s.failed === 1 ? ' is' : 's are'} with employees, and {s.cleared} {s.cleared === 1 ? 'is' : 'are'} cleared.
              {s.overdue > 0 && <span style={{ color: 'var(--wT)' }}> {s.overdue} document{s.overdue === 1 ? ' is' : 's are'} overdue.</span>}
              {s.pendingLeave > 0 && <span style={{ color: 'var(--wT)' }}> {s.pendingLeave} leave request{s.pendingLeave === 1 ? '' : 's'} waiting.</span>}
            </>
          )}
        </p>
      </Section>
      <Grid min={170}>
        <Stat title="New starters" value={s.starters} meta={`${s.inProgress} in progress · ${s.complete} complete`} onClick={() => go('hr-starters')} />
        <Stat title="Waiting for you" value={s.waiting} tone={s.waiting ? 'warn' : undefined} meta="Documents and references to verify" onClick={() => go('hr-verify')} />
        <Stat title="Failed checks" value={s.failed} meta="Waiting for employees to resubmit" onClick={() => go('hr-verify')} />
        <Stat title="Overdue documents" value={s.overdue} tone={s.overdue ? 'warn' : undefined} meta="Police check or passport past due" onClick={() => go('hr-starters')} />
        <Stat title="Interview recordings" value={s.interviews} meta={`${s.signed} letters signed`} onClick={() => go('hr-interviews')} />
      </Grid>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 14 }}>
        <Section title="Needs your attention" sub="Most urgent first">
          {attention.length === 0 ? (
            <Empty>You’re all caught up.</Empty>
          ) : (
            <Rows>
              {attention.map((a, i) => (
                <RowItem key={i}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ color: a.priority === 0 ? 'var(--rT)' : undefined }}>{a.text}</div>
                    {a.sub && <div className="muted" style={{ fontSize: 12 }}>{a.sub}</div>}
                  </div>
                  <button type="button" className="btn bg sm" onClick={() => go(a.go === 'attendance' ? 'hr-attendance' : 'hr-starters', a.employeeId)}>
                    {a.go === 'attendance' ? 'Attendance' : 'Open'}
                  </button>
                </RowItem>
              ))}
            </Rows>
          )}
        </Section>
        <Section title="Onboarding progress" sub="Least complete first" right={<button type="button" className="btn bg sm" onClick={() => go('hr-starters')}>All</button>}>
          {progress.length === 0 ? (
            <Empty>No team members yet.</Empty>
          ) : (
            <Rows>
              {progress.map((p) => (
                <RowItem key={p.employeeId} style={{ cursor: 'pointer' }}>
                  <div style={{ flex: 1, minWidth: 0 }} onClick={() => go('hr-starters', p.employeeId)}>
                    <div>{p.name} <span className="muted" style={{ fontSize: 12 }}>· {p.countryName} · updated {short(p.updatedAt.slice(0, 10))}</span></div>
                    <div style={{ marginTop: 6 }}><Bar pct={p.progress} /></div>
                  </div>
                  <span style={{ width: 44, textAlign: 'right' }}>{p.progress}%</span>
                </RowItem>
              ))}
            </Rows>
          )}
        </Section>
      </div>
      <Section title="Announcements" sub="Shown on every employee’s Home page">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 640 }}>
          <Field label="Title"><input className="inp" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Message"><textarea className="inp" maxLength={400} value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 80 }} /></Field>
          <Err>{err}</Err>
          <div>
            <button
              type="button"
              className="btn bp"
              onClick={async () => {
                setErr(null);
                if (!title.trim() || !body.trim()) return setErr('Add a title and message.');
                if (await act(() => hrAdminApi.postAnnouncement({ title, body }))) {
                  setTitle('');
                  setBody('');
                  qc.invalidateQueries({ queryKey: ['hr-admin', 'dashboard'] });
                }
              }}
            >
              Post announcement
            </button>
          </div>
        </div>
        <div style={{ marginTop: 14 }}>
          {announcements.length === 0 ? (
            <Empty>No announcements posted yet.</Empty>
          ) : (
            <Rows>
              {announcements.map((a) => (
                <RowItem key={a.id} style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontWeight: 600 }}>{a.title}</b>
                    <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>
                    <div className="muted" style={{ fontSize: 12 }}>{short(a.at.slice(0, 10), true)}{a.postedBy ? ` · ${a.postedBy}` : ''}</div>
                  </div>
                  <button
                    type="button"
                    className="btn bg sm"
                    onClick={() => ask('Remove this announcement?', async () => (await act(() => hrAdminApi.removeAnnouncement(a.id))) && qc.invalidateQueries({ queryKey: ['hr-admin', 'dashboard'] }), { label: 'Remove' })}
                  >
                    Remove
                  </button>
                </RowItem>
              ))}
            </Rows>
          )}
        </div>
      </Section>
    </div>
  );
}
