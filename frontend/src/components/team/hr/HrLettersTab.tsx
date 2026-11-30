import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye } from 'lucide-react';
import { toast } from 'sonner';
import { hrAdminApi, openFile } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Err, Field, Row2, RowItem, Rows, Section, Segs, act, useConfirm } from '@/components/hr/ui';
import { LetterView } from '@/components/hr/LetterView';
import { letterPdf } from '@/lib/hrPdf';
import { addDays, COUNTRY_NAMES, short, today } from '@/lib/hrFormat';

type T = 'prepare' | 'signed' | 'policies';

export function HrLettersTab() {
  const [t, setT] = useState<T>('prepare');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Section
        title="Letters & policies"
        sub="Prepare appointment letters, upload policies such as the NDA, and see who has signed. To issue a letter to a team member, use New starters → Employment record."
        right={<Segs<T> value={t} onChange={setT} options={[{ value: 'prepare', label: 'Prepare a letter' }, { value: 'signed', label: 'Signed letters' }, { value: 'policies', label: 'Policies & NDA' }]} />}
      />
      {t === 'prepare' && <Prepare />}
      {t === 'signed' && <Signed />}
      {t === 'policies' && <Policies />}
    </div>
  );
}

function Prepare() {
  const [v, setV] = useState<Record<string, string>>({ name: '', position: '', country: 'AU', type: 'Full-time, permanent', start: addDays(today(), 14), rate: '', monthly: '', hours: '38', award: '', manager: '', probation: '6 months', location: '' });
  const [debounced, setDebounced] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(v), 350);
    return () => clearTimeout(t);
  }, [v]);
  const q = useQuery({ queryKey: ['hr-admin', 'letter-preview', debounced], queryFn: () => hrAdminApi.letterPreview(debounced) });
  const set = (k: string, val: string) =>
    setV((o) => {
      const n = { ...o, [k]: val };
      if (k === 'country' && val !== 'AU' && n.type === 'Casual') n.type = 'Full-time, permanent';
      return n;
    });
  const isIN = v.country === 'IN';
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 14, alignItems: 'start' }}>
      <Section title="Letter details">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Field label="Employee’s full name"><input className="inp" value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Position"><input className="inp" value={v.position} onChange={(e) => set('position', e.target.value)} /></Field>
          <Field label="Country of work">
            <select className="inp" value={v.country} onChange={(e) => set('country', e.target.value)}>
              {Object.entries(COUNTRY_NAMES).filter(([c]) => c !== 'XX').map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </select>
          </Field>
          <Row2>
            <Field label="Employment type">
              <select className="inp" value={v.type} onChange={(e) => set('type', e.target.value)}>
                {['Full-time, permanent', 'Part-time, permanent', ...(v.country === 'AU' ? ['Casual'] : []), 'Fixed-term'].map((t) => <option key={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Start date"><input className="inp" type="date" value={v.start} onChange={(e) => set('start', e.target.value)} /></Field>
            {isIN ? (
              <Field label="Monthly gross pay (₹)"><input className="inp" type="number" min={1} value={v.monthly} onChange={(e) => set('monthly', e.target.value)} /></Field>
            ) : (
              <Field label="Hourly rate ($)"><input className="inp" type="number" min={1} step={0.01} value={v.rate} onChange={(e) => set('rate', e.target.value)} /></Field>
            )}
            <Field label="Hours a week"><input className="inp" type="number" min={1} max={60} step={0.5} value={v.hours} onChange={(e) => set('hours', e.target.value)} /></Field>
          </Row2>
          {v.country === 'AU' && <Field label="Award and classification"><input className="inp" value={v.award} onChange={(e) => set('award', e.target.value)} /></Field>}
          <Row2>
            <Field label="Reports to"><input className="inp" value={v.manager} onChange={(e) => set('manager', e.target.value)} /></Field>
            <Field label="Probation">
              <select className="inp" value={v.probation} onChange={(e) => set('probation', e.target.value)}>
                {['6 months', '3 months', 'None'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </Field>
          </Row2>
          <Field label="Work location"><input className="inp" value={v.location} placeholder={v.country === 'AU' ? 'Melbourne office, with hybrid work by agreement' : `Remote, ${COUNTRY_NAMES[v.country]}`} onChange={(e) => set('location', e.target.value)} /></Field>
          <button
            type="button"
            className="btn bp"
            disabled={!q.data}
            onClick={() => q.data && letterPdf(q.data.content, q.data.snapshot, q.data.employer, today()).catch(() => toast.error('Could not create the PDF'))}
          >
            <Download size={15} /> Download letter as PDF
          </button>
        </div>
      </Section>
      <div>{q.data ? <LetterView c={q.data.content} employer={q.data.employer} issuedAt={today()} /> : <LoadingBlock />}</div>
    </div>
  );
}

function Signed() {
  const q = useQuery({ queryKey: ['hr-admin', 'letters'], queryFn: hrAdminApi.letters });
  const [open, setOpen] = useState<string | null>(null);
  const one = useQuery({ queryKey: ['hr-admin', 'letter', open], queryFn: () => hrAdminApi.letter(open!), enabled: !!open });
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  return (
    <Section title="Issued and signed letters" sub="Acceptances recorded in this portal">
      {q.data.length === 0 ? (
        <Empty>No letters have been issued yet.</Empty>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl" style={{ width: '100%' }}>
            <thead><tr><th>Employee</th><th>Position</th><th>Issued</th><th>Signed as</th><th>Signed on</th><th /></tr></thead>
            <tbody>
              {q.data.map((l) => (
                <tr key={l.id}>
                  <td>{l.name} {!l.current && <Chip>Superseded</Chip>}</td>
                  <td>{l.position}</td>
                  <td>{short(l.issuedAt.slice(0, 10), true)}</td>
                  <td>{l.signedName ?? <span className="muted">Not signed</span>}</td>
                  <td>{l.signedAt ? short(l.signedAt.slice(0, 10), true) : '—'}</td>
                  <td><button type="button" className="btn bg sm" onClick={() => setOpen(open === l.id ? null : l.id)}><Eye size={13} /> {open === l.id ? 'Hide' : 'View'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && one.data && (
        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <LetterView c={one.data.content} employer={one.data.employer} issuedAt={one.data.issuedAt} signed={one.data.signedAt && one.data.signedName ? { name: one.data.signedName, at: one.data.signedAt } : null} />
          <div>
            <button
              type="button"
              className="btn bg"
              onClick={() =>
                letterPdf(one.data.content, one.data.snapshot, one.data.employer, one.data.issuedAt, one.data.signedAt && one.data.signedName ? { name: one.data.signedName, at: one.data.signedAt } : null).catch(() => toast.error('Could not create the PDF'))
              }
            >
              <Download size={15} /> Download PDF
            </button>
          </div>
        </div>
      )}
    </Section>
  );
}

function Policies() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr-admin', 'policies'], queryFn: hrAdminApi.policies });
  const { ask, el } = useConfirm();
  const [name, setName] = useState('');
  const [version, setVersion] = useState('v1.0');
  const [sign, setSign] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-admin', 'policies'] });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {el}
      <Section title="Add a policy" sub="Uploading a new version under the same name asks everyone to sign again.">
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Field label="Name" style={{ flex: '2 1 240px' }}><input className="inp" maxLength={100} placeholder="Non-disclosure agreement (NDA)" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Version" style={{ flex: '1 1 100px' }}><input className="inp" maxLength={30} value={version} onChange={(e) => setVersion(e.target.value)} /></Field>
          <label style={{ display: 'flex', gap: 6, fontSize: 13, alignSelf: 'center' }}>
            <input type="checkbox" checked={sign} onChange={(e) => setSign(e.target.checked)} /> Employees must sign it (not just acknowledge)
          </label>
          <label className="btn bp" style={{ cursor: busy ? 'wait' : 'pointer' }} onClick={(e) => { if (!name.trim()) { e.preventDefault(); setErr('Add a name first.'); } }}>
            {busy ? 'Uploading…' : 'Choose PDF and add'}
            <input
              type="file"
              hidden
              accept="application/pdf"
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setErr(null);
                setBusy(true);
                if (await act(() => hrAdminApi.addPolicy({ name, version, requiresSignature: sign, file: f }))) {
                  setName('');
                  setVersion('v1.0');
                  refresh();
                }
                setBusy(false);
              }}
            />
          </label>
        </div>
        <Err>{err}</Err>
      </Section>
      <Section title="Policies" sub={q.data?.length ? undefined : 'No policies yet'}>
        {q.isLoading ? (
          <LoadingBlock />
        ) : !q.data?.length ? (
          <Empty>Add your first policy above. Employees see it under Company policies.</Empty>
        ) : (
          <Rows>
            {q.data.map((p) => {
              const done = p.people.filter((x) => x.done).length;
              return (
                <RowItem key={p.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <b style={{ fontWeight: 500 }}>{p.name}</b>
                    {p.requiresSignature && <Chip tone="violet">Signature required</Chip>}
                    <span className="muted" style={{ fontSize: 12.5, flex: 1 }}>{p.version}{p.fileName ? ` · ${p.fileName}` : ''} · updated {short(p.updatedAt.slice(0, 10), true)}</span>
                    {p.hasFile && <button type="button" className="btn bg sm" onClick={() => openFile(hrAdminApi.policyFilePath(p.id))}>Open</button>}
                    <button type="button" className="btn bg sm" onClick={() => ask('Remove this policy from the employee portal?', async () => (await act(() => hrAdminApi.removePolicy(p.id))) && refresh(), { label: 'Remove', description: 'Past signatures stay on record.' })}>
                      Remove
                    </button>
                  </div>
                  <div className="muted" style={{ fontSize: 12.5 }}><b style={{ color: 'var(--fg)' }}>{done} of {p.people.length}</b> {p.requiresSignature ? 'signed' : 'acknowledged'}</div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {p.people.map((x) => (
                      <Chip key={x.employeeId} tone={x.done ? 'ok' : 'warn'} title={x.signedName && x.at ? `Signed as ${x.signedName} on ${new Date(x.at).toLocaleString('en-AU')}` : undefined}>
                        {x.name} · {x.done ? (p.requiresSignature && x.at ? `signed ${short(x.at.slice(0, 10))}` : 'done') : 'pending'}
                      </Chip>
                    ))}
                  </div>
                </RowItem>
              );
            })}
          </Rows>
        )}
      </Section>
    </div>
  );
}
