import { Fragment, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { hrAdminApi, openFile, type HrPersonDetail, type RosterDay } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Bar, Chip, Empty, Err, Field, Row2, Section, Segs, act, useConfirm } from '@/components/hr/ui';
import { docStateChip, duration, hrNote, totalExp, vChip, ymLabel } from '@/components/hr/verify';
import { COUNTRY_NAMES, STATUS_TONE, short, today } from '@/lib/hrFormat';
import { usePeople, VerifyActions } from './shared';

type Filter = 'all' | 'action' | 'progress' | 'done';

export function HrStartersTab({ openId, setOpenId }: { openId: string | null; setOpenId: (id: string | null) => void }) {
  const q = usePeople();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const s = search.trim().toLowerCase();
  const rows = q.data
    .filter((p) => (filter === 'action' ? p.needsAction : filter === 'progress' ? p.progress < 100 : filter === 'done' ? p.progress >= 100 : true))
    .filter((p) => !s || `${p.name} ${p.countryName}`.toLowerCase().includes(s))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return (
    <Section
      title="New starters"
      sub="Open a person to review their details, documents, references and pay settings."
      right={
        <>
          <Segs<Filter> value={filter} onChange={setFilter} options={[{ value: 'all', label: 'All' }, { value: 'action', label: 'Action needed' }, { value: 'progress', label: 'In progress' }, { value: 'done', label: 'Complete' }]} />
          <input className="inp" style={{ width: 220 }} placeholder="Search by name or country" value={search} onChange={(e) => setSearch(e.target.value)} />
        </>
      }
    >
      {rows.length === 0 ? (
        <Empty>{q.data.length ? 'No one matches this filter.' : 'No team members yet.'}</Empty>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%' }}>
            <thead>
              <tr><th>Employee</th><th>Country</th><th>Started</th><th>Progress</th><th>Bank and tax</th><th>Documents</th></tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <Fragment key={p.employeeId}>
                  <tr style={{ cursor: 'pointer' }} onClick={() => setOpenId(openId === p.employeeId ? null : p.employeeId)}>
                    <td>
                      <div>{p.name}</div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
                        <span className="muted" style={{ fontSize: 12 }}>{p.empId ?? 'No ID'}</span>
                        <Chip tone={STATUS_TONE[p.status] ?? 'ns'}>{p.status}</Chip>
                      </div>
                    </td>
                    <td>{p.countryName}</td>
                    <td>{p.startedAt ? short(p.startedAt.slice(0, 10)) : '—'}</td>
                    <td style={{ minWidth: 120 }}><Bar pct={p.progress} /> <span className="muted" style={{ fontSize: 12 }}>{p.progress}%</span></td>
                    <td>{p.bankTax ? <Chip tone="ok">Provided</Chip> : <Chip tone="warn">Missing</Chip>}</td>
                    <td>
                      {p.docsOk}/{p.docsTotal} {p.overdue.length > 0 && <Chip tone="red">{p.overdue.length} overdue</Chip>}{' '}
                      <span style={{ color: 'var(--gT)', fontSize: 12 }}>{openId === p.employeeId ? 'Hide' : 'Review'}</span>
                    </td>
                  </tr>
                  {openId === p.employeeId && (
                    <tr>
                      <td colSpan={6} style={{ background: 'rgba(var(--w),.02)' }}>
                        <PersonDetail employeeId={p.employeeId} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function PersonDetail({ employeeId }: { employeeId: string }) {
  const q = useQuery({ queryKey: ['hr-admin', 'person', employeeId], queryFn: () => hrAdminApi.person(employeeId) });
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '8px 0' }}>
      <IdStatus d={d} />
      <RecordEditor d={d} />
      <StepsAdmin d={d} />
      <DocsAdmin d={d} />
      <JobsAdmin d={d} />
      <BankTax d={d} />
    </div>
  );
}

const H = ({ children, sub }: { children: React.ReactNode; sub?: React.ReactNode }) => (
  <div style={{ marginBottom: 8 }}>
    <h3 className="disp" style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{children}</h3>
    {sub && <div className="muted" style={{ fontSize: 12.5 }}>{sub}</div>}
  </div>
);

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['hr-admin'] });
}

function IdStatus({ d }: { d: HrPersonDetail }) {
  const refresh = useRefresh();
  const { ask, el } = useConfirm();
  const [empId, setEmpId] = useState(d.record.empId ?? d.suggestedEmpId);
  const [status, setStatus] = useState(d.record.status);
  const [date, setDate] = useState(today());
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setErr(null);
    try {
      await hrAdminApi.saveIdStatus(d.employeeId, { empId, status, date });
      refresh();
    } catch (e) {
      setErr(apiErrorMessage(e));
    }
  };
  return (
    <div>
      {el}
      <H sub={<>{d.record.empId ? 'Shown to the employee on their portal, payslips and letters' : 'ID not assigned yet'}{d.record.statusDate && ` · ${d.record.status} since ${short(d.record.statusDate, true)}`}</>}>
        Employee ID and status <Chip tone={STATUS_TONE[d.record.status] ?? 'ns'}>{d.record.status}</Chip>
      </H>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Employee ID"><input className="inp" maxLength={20} value={empId} onChange={(e) => setEmpId(e.target.value.toUpperCase())} /></Field>
        <Field label="Status">
          <select className="inp" value={status} onChange={(e) => setStatus(e.target.value)}>
            {['Active', 'Nesting', 'Separation in progress', 'Terminated'].map((s) => <option key={s}>{s}</option>)}
          </select>
        </Field>
        <Field label="Effective date"><input className="inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <button type="button" className="btn bp" onClick={() => (status === 'Terminated' && d.record.status !== 'Terminated' ? ask('Mark this employee as Terminated?', save, { label: 'Mark terminated' }) : save())}>
          {d.record.empId ? 'Update' : 'Save'}
        </button>
      </div>
      <Err>{err}</Err>
    </div>
  );
}

const WD = [
  ['1', 'Mon'],
  ['2', 'Tue'],
  ['3', 'Wed'],
  ['4', 'Thu'],
  ['5', 'Fri'],
  ['6', 'Sat'],
  ['0', 'Sun'],
];

function RecordEditor({ d }: { d: HrPersonDetail }) {
  const refresh = useRefresh();
  const { ask, el } = useConfirm();
  const r = d.record;
  const [v, setV] = useState<Record<string, string>>({
    position: r.position ?? '',
    employmentType: r.employmentType,
    startDate: r.startDate ?? '',
    manager: r.manager ?? '',
    country: r.country,
    hourlyRate: r.hourlyRate === null ? '' : String(r.hourlyRate),
    monthlyGross: r.monthlyGross === null ? '' : String(r.monthlyGross),
    hoursPerWeek: String(r.hoursPerWeek),
    probation: r.probation,
    award: r.award ?? '',
    location: r.location ?? '',
    payMode: r.payMode,
    taxRate: String(r.taxRate),
    openingAl: String(r.openingAl),
    openingPl: String(r.openingPl),
  });
  const [roster, setRoster] = useState<Record<string, RosterDay> | null>(r.roster);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, val: string) => setV((o) => ({ ...o, [k]: val }));
  const isIN = v.country === 'IN';
  const save = async () => {
    setErr(null);
    try {
      await hrAdminApi.saveRecord(d.employeeId, { ...v, roster });
      refresh();
      return true;
    } catch (e) {
      setErr(apiErrorMessage(e));
      return false;
    }
  };
  const issue = async () => {
    if (!(await save())) return;
    if (await act(() => hrAdminApi.issueLetter(d.employeeId))) refresh();
  };
  const cur = d.letters[0];
  return (
    <div>
      {el}
      <H sub="Drives this person’s payslips, leave rules, document deadlines and profile">Employment record</H>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Row2>
          <Field label="Position"><input className="inp" value={v.position} onChange={(e) => set('position', e.target.value)} /></Field>
          <Field label="Employment type">
            <select className="inp" value={v.employmentType} onChange={(e) => set('employmentType', e.target.value)}>
              {['Full-time, permanent', 'Part-time, permanent', 'Fixed-term', 'Casual'].map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Start date"><input className="inp" type="date" value={v.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
          <Field label="Reports to"><input className="inp" value={v.manager} onChange={(e) => set('manager', e.target.value)} placeholder="Name, title" /></Field>
          <Field label="Country of work">
            <select className="inp" value={v.country} onChange={(e) => set('country', e.target.value)}>
              {Object.entries(COUNTRY_NAMES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select>
          </Field>
          {isIN ? (
            <Field label="Monthly gross pay (₹)"><input className="inp" type="number" min={0} step={1} value={v.monthlyGross} onChange={(e) => set('monthlyGross', e.target.value)} /></Field>
          ) : (
            <Field label="Hourly rate (A$)"><input className="inp" type="number" min={0} step={0.01} value={v.hourlyRate} onChange={(e) => set('hourlyRate', e.target.value)} /></Field>
          )}
          <Field label="Hours a week"><input className="inp" type="number" min={1} max={60} step={0.5} value={v.hoursPerWeek} onChange={(e) => set('hoursPerWeek', e.target.value)} /></Field>
          <Field label="Probation">
            <select className="inp" value={v.probation} onChange={(e) => set('probation', e.target.value)}>
              {['6 months', '3 months', 'None'].map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          {v.country === 'AU' && <Field label="Award and classification"><input className="inp" value={v.award} placeholder={d.defaults.award} onChange={(e) => set('award', e.target.value)} /></Field>}
          <Field label="Work location"><input className="inp" value={v.location} placeholder={v.country === 'AU' ? d.defaults.auLocation : `Remote, ${COUNTRY_NAMES[v.country]}`} onChange={(e) => set('location', e.target.value)} /></Field>
          <Field label="Payslips">
            <select className="inp" value={v.payMode} onChange={(e) => set('payMode', e.target.value)}>
              <option value="AUTO">Automatic (worked out from attendance)</option>
              <option value="MANUAL">Manual (HR enters each payslip)</option>
            </select>
          </Field>
          {!isIN && <Field label="Tax withheld on automatic payslips (%)"><input className="inp" type="number" min={0} max={60} step={0.1} value={v.taxRate} onChange={(e) => set('taxRate', e.target.value)} /></Field>}
          {!isIN && <Field label="Opening annual leave (hours)"><input className="inp" type="number" step={0.1} value={v.openingAl} onChange={(e) => set('openingAl', e.target.value)} /></Field>}
          {!isIN && <Field label="Opening personal leave (hours)"><input className="inp" type="number" step={0.1} value={v.openingPl} onChange={(e) => set('openingPl', e.target.value)} /></Field>}
        </Row2>
        <RosterEditor roster={roster} setRoster={setRoster} />
        <Err>{err}</Err>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn bp" onClick={async () => (await save()) && act(async () => ({ message: 'Employment record saved' }))}>Save record</button>
          <button type="button" className="btn bg" onClick={() => (cur ? ask('Re-issue the letter?', issue, { description: 'The employee will need to sign it again.', label: 'Re-issue' }) : issue())}>
            {cur ? 'Re-issue appointment letter' : 'Issue appointment letter'}
          </button>
          <span className="muted" style={{ fontSize: 12.5 }}>
            {cur ? <>Letter issued {short(cur.issuedAt.slice(0, 10), true)} · {cur.signedAt ? <b style={{ color: 'var(--gT)' }}>signed</b> : 'not signed yet'}</> : 'No letter issued yet'} · Policies done {d.policiesDone} of {d.policiesTotal}
          </span>
        </div>
      </div>
    </div>
  );
}

function RosterEditor({ roster, setRoster }: { roster: Record<string, RosterDay> | null; setRoster: (r: Record<string, RosterDay> | null) => void }) {
  const custom = !!roster && Object.keys(roster).length > 0;
  const cur = roster ?? {};
  const upd = (k: string, patch: Partial<RosterDay> | null) => {
    const next = { ...cur };
    if (patch === null) delete next[k];
    else next[k] = { ...(next[k] ?? { start: '09:00', end: '17:30', location: 'Office', breakMin: 30 }), ...patch };
    setRoster(next);
  };
  return (
    <div style={{ padding: 12, borderRadius: 12, border: '1px solid rgba(var(--w),.08)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <b style={{ fontWeight: 500 }}>Roster</b>
        <label style={{ display: 'flex', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={custom}
            onChange={(e) =>
              setRoster(
                e.target.checked
                  ? { 1: { start: '09:00', end: '17:30', location: 'Office', breakMin: 30 }, 2: { start: '09:00', end: '17:30', location: 'Office', breakMin: 30 }, 3: { start: '09:00', end: '17:30', location: 'Office', breakMin: 30 }, 4: { start: '09:00', end: '17:30', location: 'Office', breakMin: 30 }, 5: { start: '09:00', end: '17:30', location: 'Office', breakMin: 30 } }
                  : null
              )
            }
          />
          Set a custom roster (otherwise the country default is used)
        </label>
      </div>
      {custom && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10, overflowX: 'auto' }}>
          {WD.map(([k, label]) => {
            const r = cur[k];
            return (
              <div key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', minWidth: 560 }}>
                <label style={{ width: 70, display: 'flex', gap: 6 }}>
                  <input type="checkbox" checked={!!r} onChange={(e) => upd(k, e.target.checked ? {} : null)} /> {label}
                </label>
                {r ? (
                  <>
                    <input className="inp" type="time" value={r.start} onChange={(e) => upd(k, { start: e.target.value })} style={{ width: 120 }} />
                    <span className="muted">to</span>
                    <input className="inp" type="time" value={r.end} onChange={(e) => upd(k, { end: e.target.value })} style={{ width: 120 }} />
                    <input className="inp" type="number" min={0} max={240} value={r.breakMin} onChange={(e) => upd(k, { breakMin: Number(e.target.value) })} style={{ width: 80 }} aria-label="Break minutes" />
                    <span className="muted" style={{ fontSize: 12 }}>min break</span>
                    <input className="inp" value={r.location} onChange={(e) => upd(k, { location: e.target.value })} style={{ flex: 1, minWidth: 120 }} placeholder="Location" />
                  </>
                ) : (
                  <span className="muted" style={{ fontSize: 13 }}>Day off</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function StepsAdmin({ d }: { d: HrPersonDetail }) {
  const refresh = useRefresh();
  const mark = async (step: string, verified: boolean) => (await act(() => hrAdminApi.verifyStep(d.employeeId, step, verified))) && refresh();
  return (
    <div>
      <H sub={`${d.progress}% complete · ${d.verifiedCount} of ${d.steps.length} verified`}>Onboarding steps</H>
      {d.steps.map((s) => (
        <div key={s.key} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderBottom: '1px solid rgba(var(--w),.06)' }}>
          <span style={{ flex: 1, minWidth: 160 }}>{s.title}</span>
          {s.verified?.ok ? (
            <Chip tone="ok">✓ Verified{s.verified.auto ? ' (all items checked)' : ''}</Chip>
          ) : s.verified?.changed ? (
            <Chip tone="warn">Changed since verified</Chip>
          ) : s.verified?.why ? (
            <Chip tone="warn">{s.verified.why}</Chip>
          ) : s.done ? (
            <Chip>Complete · not verified</Chip>
          ) : s.draft ? (
            <Chip tone="warn">Draft</Chip>
          ) : (
            <Chip tone="red">Not complete</Chip>
          )}
          {!s.verified?.auto &&
            (s.verified?.changed ? (
              <>
                <button type="button" className="btn bg sm" onClick={() => mark(s.key, false)}>Clear</button>
                <button type="button" className="btn bp sm" onClick={() => mark(s.key, true)}>Verify again</button>
              </>
            ) : s.verified ? (
              <button type="button" className="btn bg sm" onClick={() => mark(s.key, false)}>Undo</button>
            ) : (
              <button type="button" className="btn bp sm" disabled={!s.done} title={s.done ? undefined : 'The employee hasn’t completed this step'} onClick={() => mark(s.key, true)}>
                Mark verified
              </button>
            ))}
        </div>
      ))}
    </div>
  );
}

function DocsAdmin({ d }: { d: HrPersonDetail }) {
  return (
    <div>
      <H>Documents</H>
      {d.docs.map((r) => {
        const doc = r.doc;
        const m = doc?.meta ?? {};
        const meta =
          r.kind === 'aadhaar' && m.last4
            ? `ends ${m.last4} · ${m.consent ? 'consent given' : 'no consent'}`
            : r.kind === 'police' && m.issuer
              ? `Issued by ${m.issuer}${m.issued ? ` on ${short(m.issued, true)}` : ''}`
              : r.kind === 'passport' && m.expiry
                ? `Expires ${short(m.expiry, true)}`
                : r.kind === 'aadhaar'
                  ? 'Verify by scanning the Secure QR code with UIDAI’s QR Code Reader app'
                  : r.kind === 'pan'
                    ? 'Check on the Income Tax e-filing portal: Verify Your PAN'
                    : '';
        return (
          <div key={r.kind} style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap', padding: '10px 0', borderBottom: '1px solid rgba(var(--w),.06)' }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div>{r.title}</div>
              {meta && <div className="muted" style={{ fontSize: 12.5 }}>{meta}{doc?.verifiedAt ? ` · Verified ${short(doc.verifiedAt.slice(0, 10))}` : ''}</div>}
              {doc && hrNote(doc)}
            </div>
            {docStateChip(r)}
            {doc?.hasFile && (
              <button type="button" className="btn bg sm" onClick={() => openFile(hrAdminApi.docFilePath(doc.id))}>
                <Eye size={14} /> Open
              </button>
            )}
            {doc && (doc.hasFile || doc.status !== 'PENDING') && <VerifyActions type="doc" id={doc.id} status={doc.status} verifyLabel={r.kind === 'aadhaar' ? 'Mark verified (QR scanned)' : 'Mark verified'} />}
          </div>
        );
      })}
    </div>
  );
}

function JobsAdmin({ d }: { d: HrPersonDetail }) {
  const ex = d.onboarding.experience ?? {};
  const p = d.onboarding.personal ?? {};
  const total = totalExp(d.jobs);
  return (
    <div>
      <H sub={<>{[p.email, p.mobile].filter(Boolean).join(' · ')}</>}>
        Work experience · total {total.text} · {ex.consent ? 'consent to contact given' : 'no consent yet'}
      </H>
      {ex.fresher ? (
        <Empty>First job, no previous employers.</Empty>
      ) : d.jobs.length === 0 ? (
        <Empty>Not added yet.</Empty>
      ) : (
        d.jobs.map((j) => (
          <div key={j.id} style={{ padding: '10px 0', borderBottom: '1px solid rgba(var(--w),.06)', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <b style={{ fontWeight: 500 }}>{j.title} · {j.company}</b>
              {vChip(j.status)}
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              {ymLabel(j.fromYm)} – {j.current ? 'Present' : ymLabel(j.toYm)} · {duration(j.fromYm, j.toYm, j.current)} · {j.location}
            </div>
            <div style={{ fontSize: 13 }}>
              Referee: {j.refName}, {j.refRole} · <a href={`tel:${j.refPhone}`} style={{ color: 'var(--gT)' }}>{j.refPhone}</a> · <a href={`mailto:${j.refEmail}`} style={{ color: 'var(--gT)' }}>{j.refEmail}</a>
            </div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              Reason for leaving: {j.leaving} · CTC {j.ctcCur} {j.ctc.toLocaleString()} a year · Gross {j.ctcCur} {j.gross.toLocaleString()} a month
              {j.website && <> · <a href={j.website} target="_blank" rel="noreferrer" style={{ color: 'var(--gT)' }}>Website</a></>}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}>
              {j.payslips.map((s) => (
                <button key={s.index} type="button" className="linkbtn" style={{ color: 'var(--gT)' }} onClick={() => openFile(hrAdminApi.jobPayslipPath(j.id, s.index))}>
                  Payslip {s.index + 1}
                </button>
              ))}
              {j.payslips.length === 0 && <span className="muted">No payslips uploaded</span>}
            </div>
            {hrNote(j)}
            <VerifyActions type="job" id={j.id} status={j.status} verifyLabel="Mark reference checked" disabledReason={ex.consent ? null : 'Waiting for the employee’s consent'} />
          </div>
        ))
      )}
    </div>
  );
}

function BankTax({ d }: { d: HrPersonDetail }) {
  const b = d.bank;
  const t = d.tax;
  const sup = d.onboarding.super;
  const p = d.onboarding.personal;
  const e = d.onboarding.emergency;
  const kv = (rows: [string, unknown][]) =>
    rows
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '4px 0', fontSize: 13, borderBottom: '1px solid rgba(var(--w),.05)' }}>
          <span className="muted">{k}</span>
          <span style={{ textAlign: 'right', wordBreak: 'break-word' }}>{String(v)}</span>
        </div>
      ));
  return (
    <div>
      <H sub="Visible only to admins. Bank and tax details are stored encrypted.">Personal, bank and tax details</H>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 16 }}>
        <div>
          <b style={{ fontWeight: 500, fontSize: 13 }}>Personal</b>
          {p ? kv([['Legal name', [p.first, p.middle, p.last].filter(Boolean).join(' ')], ['Preferred', p.preferred], ['Date of birth', p.dob], ['Email', p.email], ['Phone', p.mobile], ['Address', [p.street, p.suburb, p.state || p.region, p.postcode].filter(Boolean).join(', ')]]) : <Empty>Not provided.</Empty>}
          {e && <><b style={{ fontWeight: 500, fontSize: 13, display: 'block', marginTop: 10 }}>Emergency contact</b>{kv([['Name', e.name], ['Relationship', e.relation], ['Phone', e.phone]])}</>}
        </div>
        <div>
          <b style={{ fontWeight: 500, fontSize: 13 }}>Bank</b>
          {b ? kv([['Account name', b.acctName], ['Bank', b.bankName], ['BSB', b.bsb], ['IFSC', b.ifsc], ['IBAN', b.iban], ['Routing', b.routing], ['Account', b.acct || b.nzAcct], ['SWIFT', b.swift], ['Branch', [b.bankAddr, b.bankCity, b.bankState || b.bankRegion, b.bankPostcode].filter(Boolean).join(', ')], ['Country', b.country]]) : <Empty>Not provided.</Empty>}
        </div>
        <div>
          <b style={{ fontWeight: 500, fontSize: 13 }}>Tax{sup ? ' and super' : ''}</b>
          {t ? kv([['TFN declaration', t.done ? 'Submitted through myGov' : undefined], ['Tax ID', t.taxId], ['Residency', t.residency === 'res' ? 'Australian resident (contact them)' : t.residency === 'non' ? 'Not an Australian resident' : undefined]]) : <Empty>Not provided.</Empty>}
          {sup && kv([['Super choice', sup.choice === 'own' ? 'Own fund' : sup.choice === 'stapled' ? 'Stapled fund' : sup.choice === 'default' ? 'Default fund' : undefined], ['Fund', sup.fund], ['USI', sup.usi], ['Member no.', sup.member]])}
        </div>
      </div>
    </div>
  );
}

