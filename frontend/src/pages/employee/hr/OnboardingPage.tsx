import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, Pencil, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage } from '@/api/client';
import { hrApi, openFile, type DocReqItem, type HrOnboarding, type JobItem, type Rec } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Bar, Chip, Empty, Err, Field, PageHead, Row2, Section, act, useConfirm } from '@/components/hr/ui';
import { docStateChip, duration, totalExp, VerifyBox, vChip, ymLabel } from '@/components/hr/verify';
import { COUNTRY_NAMES, CURRENCIES, CUR_BY, diffDays, short, stamp, today } from '@/lib/hrFormat';

const AU_STATES = ['VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT'];

export default function HrOnboardingPage() {
  const q = useQuery({ queryKey: ['hr', 'onboarding'], queryFn: hrApi.onboarding });
  const [picked, setStep] = useState<string | null>(null);
  const d = q.data;
  const step = picked ?? (d ? (d.steps.find((s) => !s.done) ?? d.steps[0]).key : null);
  if (q.isLoading) return <div className="ec-page"><LoadingBlock /></div>;
  if (q.isError || !d) return <div className="ec-page"><ErrorState onRetry={() => q.refetch()} /></div>;
  const idx = Math.max(0, d.steps.findIndex((s) => s.key === step));
  const cur = d.steps[idx];
  const next = () => setStep(d.steps[Math.min(d.steps.length - 1, idx + 1)].key);

  return (
    <div className="ec-page">
      <PageHead
        eyebrow="Getting started"
        title="Onboarding"
        sub="Complete each step before your first pay run. You can save and come back."
        right={
          <div style={{ minWidth: 240 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }} className="muted">
              <span>Progress</span>
              <span>{d.progress}% · {d.verifiedCount} of {d.steps.length} verified</span>
            </div>
            <div style={{ marginTop: 6 }}><Bar pct={d.progress} /></div>
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              {d.updatedAt ? `${d.progress >= 100 ? 'All steps complete. ' : ''}Last saved ${stamp(d.updatedAt)}.` : 'Your answers are saved as you go, so you can finish later.'}
            </div>
          </div>
        }
      />
      {d.verification.total > 0 && (
        <Section title="Verification" sub={`${d.verification.cleared} cleared · ${d.verification.pending} waiting for HR · ${d.verification.failed.length} failed`} right={d.verification.cleared === d.verification.total ? <Chip tone="ok">All cleared</Chip> : undefined}>
          {d.verification.failed.map((f, i) => (
            <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderBottom: '1px solid rgba(var(--w),.06)' }}>
              <span style={{ flex: 1, color: 'var(--rT)' }}>{f.title} · {f.reason}</span>
              <button type="button" className="btn bg sm" onClick={() => setStep(f.step === 'bank' ? 'bank' : f.step)}>Fix and resubmit</button>
            </div>
          ))}
        </Section>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 14, alignItems: 'start' }}>
        <Section style={{ padding: 10 }}>
          {d.steps.map((s, i) => (
            <button
              key={s.key}
              type="button"
              onClick={() => setStep(s.key)}
              style={{
                display: 'flex',
                gap: 10,
                alignItems: 'center',
                width: '100%',
                textAlign: 'left',
                padding: '10px 12px',
                borderRadius: 10,
                border: 0,
                cursor: 'pointer',
                background: s.key === cur.key ? 'rgba(var(--w),.07)' : 'transparent',
                color: 'inherit',
              }}
            >
              <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', flex: 'none', fontSize: 12, background: s.done ? 'var(--brand)' : 'rgba(var(--w),.08)', color: s.done ? '#fff' : undefined }}>
                {s.done ? <Check size={14} /> : i + 1}
              </span>
              <span style={{ flex: 1 }}>
                <span style={{ display: 'block' }}>{s.title}</span>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {s.verified?.ok ? '✓ Verified' : s.verified?.changed ? 'Re-check needed' : s.draft ? 'Draft saved' : s.done ? 'Complete' : 'Not complete'}
                </span>
              </span>
            </button>
          ))}
        </Section>
        <Section
          title={cur.title}
          sub={`Step ${idx + 1} of ${d.steps.length}`}
          right={cur.verified?.ok ? <Chip tone="ok">✓ Verified by HR{cur.verified.at ? ` · ${short(cur.verified.at.slice(0, 10))}` : ''}</Chip> : cur.verified?.changed ? <Chip tone="warn">Changed · HR will re-check</Chip> : cur.done ? <Chip>Complete · waiting for HR</Chip> : undefined}
        >
          {cur.key === 'personal' && <PersonalStep d={d} onNext={next} />}
          {cur.key === 'emergency' && <SimpleStep d={d} step="emergency" onNext={next} />}
          {cur.key === 'bank' && <BankStep d={d} onNext={next} />}
          {cur.key === 'tax' && <TaxStep d={d} onNext={next} />}
          {cur.key === 'super' && <SuperStep d={d} onNext={next} />}
          {cur.key === 'ident' && <IdentStep d={d} onNext={next} />}
          {cur.key === 'experience' && <ExperienceStep d={d} />}
        </Section>
      </div>
    </div>
  );
}

/* ─── generic step form ─────────────────────────────────── */

function useStep(d: HrOnboarding, step: string, initial: Rec, onNext?: () => void) {
  const qc = useQueryClient();
  const [v, setV] = useState<Rec>(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, val: string | boolean) => setV((o) => ({ ...o, [k]: val }));
  const save = async (draft: boolean) => {
    setErr(null);
    setBusy(true);
    try {
      const r = await hrApi.saveStep(step, v, draft);
      toast.success(draft ? 'Saved. Come back any time to finish.' : r.message);
      await qc.invalidateQueries({ queryKey: ['hr'] });
      if (!draft && !r.data.draft) onNext?.();
    } catch (e) {
      setErr(apiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const actions = (
    <>
      <Err>{err}</Err>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn bp" disabled={busy} onClick={() => save(false)}>Save and continue</button>
        <button type="button" className="btn bg" disabled={busy} onClick={() => save(true)}>Save and finish later</button>
      </div>
    </>
  );
  return { v, set, actions, d };
}

const Txt = ({ label, k, v, set, type = 'text', placeholder, hint }: { label: string; k: string; v: Rec; set: (k: string, val: string) => void; type?: string; placeholder?: string; hint?: string }) => (
  <Field label={label} hint={hint}>
    <input className="inp" type={type} placeholder={placeholder} value={String(v[k] ?? '')} onChange={(e) => set(k, e.target.value)} />
  </Field>
);

function PersonalStep({ d, onNext }: { d: HrOnboarding; onNext: () => void }) {
  const init: Rec = { country: d.country, first: d.account?.firstName, last: d.account?.lastName, email: d.account?.email, mobile: d.account?.phone ?? '', ...d.data.personal };
  const { v, set, actions } = useStep(d, 'personal', init, onNext);
  const au = v.country === 'AU';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Field label="Country you work in" hint="Changing your country updates your holidays, bank, tax and letter details across the portal.">
        <select className="inp" value={String(v.country ?? 'AU')} onChange={(e) => set('country', e.target.value)}>
          {Object.entries(COUNTRY_NAMES).map(([c, n]) => <option key={c} value={c}>{n}</option>)}
        </select>
      </Field>
      <Row2>
        <Txt label="First name" k="first" v={v} set={set} />
        <Txt label="Middle name (optional)" k="middle" v={v} set={set} />
        <Txt label="Last name (surname)" k="last" v={v} set={set} />
        <Txt label="Preferred name (optional)" k="preferred" v={v} set={set} />
        <Txt label="Date of birth" k="dob" type="date" v={v} set={set} />
        <Txt label="Personal email address" k="email" type="email" v={v} set={set} />
        <Txt label="Phone number, with country code" k="mobile" v={v} set={set} placeholder="+91 98765 43210" />
      </Row2>
      <Txt label="Street address" k="street" v={v} set={set} />
      <Row2>
        <Txt label={au ? 'Suburb' : 'City or town'} k="suburb" v={v} set={set} />
        {au ? (
          <Field label="State">
            <select className="inp" value={String(v.state ?? '')} onChange={(e) => set('state', e.target.value)}>
              <option value="">Choose…</option>
              {AU_STATES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
        ) : (
          <Txt label="State, province or region" k="region" v={v} set={set} />
        )}
        <Txt label={au ? 'Postcode' : 'Postal code'} k="postcode" v={v} set={set} />
      </Row2>
      {actions}
    </div>
  );
}

function SimpleStep({ d, step, onNext }: { d: HrOnboarding; step: 'emergency'; onNext: () => void }) {
  const { v, set, actions } = useStep(d, step, { ...d.data.emergency }, onNext);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="muted" style={{ margin: 0 }}>Who we call if something happens.</p>
      <Row2>
        <Txt label="Contact’s name" k="name" v={v} set={set} />
        <Txt label="Relationship to you" k="relation" v={v} set={set} />
        <Txt label="Contact’s phone, with country code" k="phone" v={v} set={set} />
      </Row2>
      {actions}
    </div>
  );
}

function BankStep({ d, onNext }: { d: HrOnboarding; onNext: () => void }) {
  const c = d.country;
  const au = c === 'AU';
  const { v, set, actions } = useStep(d, 'bank', d.bank.country === c ? { ...d.bank } : {}, onNext);
  const proof = d.docReq.find((r) => r.kind === 'bankproof');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Row2>
        <Txt label="Account holder’s name" k="acctName" v={v} set={set} />
        <Txt label="Bank name" k="bankName" v={v} set={set} />
        {au && <Txt label="BSB" k="bsb" v={v} set={set} placeholder="000-000" />}
        {c === 'NZ' && <Txt label="Account number" k="nzAcct" v={v} set={set} placeholder="00-0000-0000000-00" />}
        {c === 'IN' && <Txt label="IFSC" k="ifsc" v={v} set={set} placeholder="ABCD0123456" />}
        {c === 'UK' && <Txt label="IBAN" k="iban" v={v} set={set} placeholder="GB29 NWBK 6016 1331 9268 19" />}
        {c === 'US' && <Txt label="ABA routing number" k="routing" v={v} set={set} />}
        {c !== 'NZ' && c !== 'UK' && <Txt label={['AU', 'IN', 'US'].includes(c) ? 'Account number' : 'Account number or IBAN'} k="acct" v={v} set={set} />}
        {!au && <Txt label="Bank SWIFT/BIC code" k="swift" v={v} set={set} placeholder="ANZBAU3M" />}
      </Row2>
      <Txt label="Bank branch street address" k="bankAddr" v={v} set={set} placeholder="Branch name and street" />
      <Row2>
        <Txt label={au ? 'Suburb' : 'City or town'} k="bankCity" v={v} set={set} />
        {au ? (
          <Field label="State">
            <select className="inp" value={String(v.bankState ?? '')} onChange={(e) => set('bankState', e.target.value)}>
              <option value="">Choose…</option>
              {AU_STATES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </Field>
        ) : (
          <Txt label="State or region" k="bankRegion" v={v} set={set} />
        )}
        <Txt label="Postcode" k="bankPostcode" v={v} set={set} />
      </Row2>
      {proof && <DocCard r={proof} />}
      <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
        {au ? 'Your bank details are visible only to you and Eloma Group payroll.' : 'We pay you from Australia by international transfer. Your bank may charge a fee to receive it. These details are visible only to you and Eloma Group payroll.'}
      </p>
      {actions}
    </div>
  );
}

function TaxStep({ d, onNext }: { d: HrOnboarding; onNext: () => void }) {
  const au = d.country === 'AU';
  const { v, set, actions } = useStep(d, 'tax', { ...d.tax }, onNext);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {au ? (
        <>
          <p style={{ margin: 0 }}>
            Complete your tax file number declaration online so the ATO sends it straight to us. Sign in to myGov, open the ATO service, then go to Employment → Employee commencement form.
          </p>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>We don’t collect your tax file number in this portal. Until we receive your declaration, tax may be withheld at the highest rate.</p>
          <label style={{ display: 'flex', gap: 8 }}>
            <input type="checkbox" checked={v.done === true || v.done === 'true'} onChange={(e) => set('done', e.target.checked)} />
            I’ve submitted my TFN declaration through myGov
          </label>
        </>
      ) : (
        <>
          <p style={{ margin: 0 }}>Eloma Group pays you from Australia without deducting tax. You’re responsible for paying tax and social security on your income as required by the laws of {d.countryName}.</p>
          <Row2>
            <Txt label={`Your ${d.taxIdLabel}`} k="taxId" v={v} set={set} />
            <Field label="Australian tax residency">
              <select className="inp" value={String(v.residency ?? '')} onChange={(e) => set('residency', e.target.value)}>
                <option value="">Choose…</option>
                <option value="non">I’m not an Australian resident for tax purposes</option>
                <option value="res">I am, or might be, an Australian resident for tax purposes</option>
              </select>
            </Field>
          </Row2>
          {v.residency === 'res' && <p style={{ margin: 0, color: 'var(--wT)', fontSize: 13 }}>HR will contact you. You may also need to complete a TFN declaration through myGov.</p>}
        </>
      )}
      {actions}
    </div>
  );
}

function SuperStep({ d, onNext }: { d: HrOnboarding; onNext: () => void }) {
  const { v, set, actions } = useStep(d, 'super', { ...d.data.super }, onNext);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Field label="Where should your super go?">
        <select className="inp" value={String(v.choice ?? '')} onChange={(e) => set('choice', e.target.value)}>
          <option value="">Choose…</option>
          <option value="own">My existing fund</option>
          <option value="stapled">My stapled fund (we’ll ask the ATO)</option>
          <option value="default">Eloma Group’s default fund</option>
        </select>
      </Field>
      {v.choice === 'own' && (
        <Row2>
          <Txt label="Fund name" k="fund" v={v} set={set} />
          <Txt label="Fund USI" k="usi" v={v} set={set} />
          <Txt label="Member number" k="member" v={v} set={set} />
        </Row2>
      )}
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>If you don’t choose, the law requires us to pay into your stapled fund if you have one.</p>
      {actions}
    </div>
  );
}

/* ─── documents ─────────────────────────────────────────── */

function DocCard({ r }: { r: DocReqItem }) {
  const qc = useQueryClient();
  const { ask, el } = useConfirm();
  const doc = r.doc;
  const [busy, setBusy] = useState(false);
  const [aadhaar, setAadhaar] = useState('');
  const [meta, setMeta] = useState({ issuer: doc?.meta.issuer ?? '', issued: doc?.meta.issued ?? '', expiry: doc?.meta.expiry ?? '' });
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr', 'onboarding'] });
  const locked = doc?.status === 'VERIFIED' || doc?.status === 'OVERRIDE';
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return toast.error('That file is over 20 MB. Take a smaller photo or compress the PDF.');
    setBusy(true);
    await act(() => hrApi.uploadDoc(r.kind, f));
    setBusy(false);
    refresh();
  };
  const saveMeta = async (v: Record<string, unknown>) => (await act(() => hrApi.docMeta(r.kind, v), 'Saved')) && refresh();
  const expiry = doc?.meta.expiry;
  const expDays = expiry ? diffDays(today(), expiry) : null;
  return (
    <div style={{ padding: 14, borderRadius: 12, border: '1px solid rgba(var(--w),.08)', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {el}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <b style={{ fontWeight: 500 }}>{r.title}</b>
          {r.days && <div className="muted" style={{ fontSize: 12 }}>Required within {r.days} days of joining</div>}
        </div>
        {docStateChip(r)}
      </div>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>{r.hint}</p>
      {r.kind === 'aadhaar' && !locked && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {doc?.meta.last4 ? (
            <Chip tone="ok">Number checked · ends {doc.meta.last4}</Chip>
          ) : (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <input className="inp" style={{ flex: '1 1 200px' }} inputMode="numeric" maxLength={14} placeholder="12-digit Aadhaar number" value={aadhaar} onChange={(e) => setAadhaar(e.target.value)} />
              <button type="button" className="btn bg sm" onClick={() => saveMeta({ number: aadhaar })}>Check number</button>
            </div>
          )}
          <span className="muted" style={{ fontSize: 12 }}>The number’s check digit is tested here. Only the last 4 digits are kept. Nothing is sent to UIDAI.</span>
          <label style={{ display: 'flex', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={!!doc?.meta.consent} onChange={(e) => saveMeta({ consent: e.target.checked })} />
            I consent to Eloma Group verifying my Aadhaar offline by scanning its Secure QR code, only to confirm my identity for employment.
          </label>
        </div>
      )}
      {r.kind === 'police' && !locked && (
        <Row2>
          <Field label="Issued by"><input className="inp" maxLength={80} placeholder="For example, Bengaluru City Police" value={meta.issuer} onChange={(e) => setMeta({ ...meta, issuer: e.target.value })} onBlur={() => saveMeta({ issuer: meta.issuer })} /></Field>
          <Field label="Date issued"><input className="inp" type="date" value={meta.issued} onChange={(e) => setMeta({ ...meta, issued: e.target.value })} onBlur={() => saveMeta({ issued: meta.issued })} /></Field>
        </Row2>
      )}
      {r.kind === 'passport' && !locked && (
        <Field label="Passport expiry date">
          <input className="inp" type="date" value={meta.expiry} onChange={(e) => setMeta({ ...meta, expiry: e.target.value })} onBlur={() => saveMeta({ expiry: meta.expiry })} />
        </Field>
      )}
      {expDays !== null && expDays < 183 && <Chip tone="red">{expDays < 0 ? 'Expired · renew soon' : 'Expires within 6 months · renew soon'}</Chip>}
      <VerifyBox v={doc} />
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {!locked && (
          <label className="btn bp sm" style={{ cursor: busy ? 'wait' : 'pointer' }}>
            <Upload size={14} /> {busy ? 'Uploading…' : doc?.status === 'FAILED' ? 'Upload new file to resubmit' : doc?.hasFile ? 'Replace' : 'Upload'}
            <input type="file" hidden accept={r.image ? 'image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp,application/pdf'} disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
          </label>
        )}
        {doc?.hasFile && (
          <button type="button" className="btn bg sm" onClick={() => openFile(hrApi.docFilePath(r.kind))}>
            <Eye size={14} /> View
          </button>
        )}
        {doc?.hasFile && !locked && (
          <button type="button" className="btn bg sm" onClick={() => ask('Remove this file?', async () => (await act(() => hrApi.removeDoc(r.kind))) && refresh(), { label: 'Remove' })}>
            <Trash2 size={14} /> Remove
          </button>
        )}
        {doc?.fileName && <span className="muted" style={{ fontSize: 12 }}>{doc.fileName}</span>}
      </div>
    </div>
  );
}

function IdentStep({ d, onNext }: { d: HrOnboarding; onNext: () => void }) {
  const reqs = d.docReq.filter((r) => r.kind !== 'bankproof');
  const ok = reqs.filter((r) => r.doc && (['VERIFIED', 'OVERRIDE'].includes(r.doc.status) || (r.doc.status !== 'FAILED' && r.doc.hasFile))).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        {ok} of {reqs.length} documents done. Upload JPG, PNG or PDF files up to 20 MB. Only you and Eloma Group HR can open them.
        {!d.startDate && reqs.some((r) => r.days) && ' Due dates appear once HR sets your start date.'}
      </p>
      {reqs.map((r) => <DocCard key={r.kind} r={r} />)}
      <div><button type="button" className="btn bp" onClick={onNext}>Continue</button></div>
    </div>
  );
}

/* ─── work experience ───────────────────────────────────── */

const EMPTY_JOB: Rec = { company: '', website: '', title: '', fromYm: '', toYm: '', current: false, location: '', leaving: '', ctcCur: '', ctc: '', gross: '', refName: '', refRole: '', refPhone: '', refEmail: '' };

function ExperienceStep({ d }: { d: HrOnboarding }) {
  const qc = useQueryClient();
  const { ask, el } = useConfirm();
  const [editing, setEditing] = useState<JobItem | 'new' | null>(null);
  const ex = d.data.experience ?? {};
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr'] });
  const saveFlag = async (v: Record<string, boolean>) => (await act(() => hrApi.saveStep('experience', v))) && refresh();
  const total = totalExp(d.jobs);
  const latestId = d.jobs[0]?.id;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {el}
      <p className="muted" style={{ margin: 0 }}>List your recent jobs, most recent first, with a verification person for each one. Include at least your last two employers if you have them.</p>
      <label style={{ display: 'flex', gap: 8 }}>
        <input type="checkbox" checked={!!ex.fresher} onChange={(e) => saveFlag({ fresher: e.target.checked })} />
        I don’t have previous work experience (this is my first job)
      </label>
      {!ex.fresher && (
        <>
          {d.jobs.length > 0 && (
            <div className="muted" style={{ fontSize: 13 }}>
              Total experience: <b style={{ color: 'var(--fg)' }}>{total.text}</b> · Across {d.jobs.length} {d.jobs.length === 1 ? 'company' : 'companies'}{total.overlap ? ' · overlapping periods counted once' : ''}
            </div>
          )}
          {d.jobs.map((j) => (
            <div key={j.id} style={{ padding: 14, borderRadius: 12, border: '1px solid rgba(var(--w),.08)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <div>
                  <b style={{ fontWeight: 500 }}>{j.title} · {j.company}</b>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {ymLabel(j.fromYm)} – {j.current ? 'Present' : ymLabel(j.toYm)} · {duration(j.fromYm, j.toYm, j.current)} · {j.location}
                  </div>
                </div>
                {vChip(j.status, 'Waiting for HR')}
              </div>
              <div className="muted" style={{ fontSize: 12.5 }}>
                CTC {j.ctcCur} {j.ctc.toLocaleString()} a year · Gross {j.ctcCur} {j.gross.toLocaleString()} a month · Referee {j.refName} ({j.refRole})
              </div>
              <JobPayslips j={j} latest={j.id === latestId} />
              <VerifyBox v={j} />
              {!['VERIFIED', 'OVERRIDE'].includes(j.status) && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="btn bg sm" onClick={() => setEditing(j)}><Pencil size={14} /> {j.status === 'FAILED' ? 'Edit and resubmit' : 'Edit'}</button>
                  {j.status === 'FAILED' && <button type="button" className="btn bg sm" onClick={async () => (await act(() => hrApi.resubmitJob(j.id))) && refresh()}>Resubmit without changes</button>}
                  <button type="button" className="btn bg sm" onClick={() => ask('Remove this job?', async () => (await act(() => hrApi.removeJob(j.id))) && refresh(), { label: 'Remove' })}><Trash2 size={14} /> Remove</button>
                </div>
              )}
            </div>
          ))}
          {editing ? (
            <JobForm d={d} job={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
          ) : (
            <div><button type="button" className="btn bp" onClick={() => setEditing('new')}>Add a job</button></div>
          )}
          {d.jobs.length > 0 && (
            <label style={{ display: 'flex', gap: 8 }}>
              <input type="checkbox" checked={!!ex.consent} onChange={(e) => saveFlag({ consent: e.target.checked })} />
              I agree that Eloma Group can contact the people listed to verify my employment history.
            </label>
          )}
        </>
      )}
      {d.jobs.length === 0 && ex.fresher === undefined && <Empty>Add your jobs, or tick the box if this is your first job.</Empty>}
    </div>
  );
}

function JobPayslips({ j, latest }: { j: JobItem; latest: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const locked = ['VERIFIED', 'OVERRIDE'].includes(j.status);
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
      <span className="muted">Payslips {j.payslips.length} uploaded</span>
      {latest && j.payslips.length < 3 && <Chip tone="warn">3 needed for your most recent job</Chip>}
      {j.payslips.map((p) => (
        <span key={p.index} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <button type="button" className="linkbtn" style={{ color: 'var(--gT)' }} onClick={() => openFile(hrApi.jobPayslipPath(j.id, p.index))}>{p.fileName}</button>
          {!locked && (
            <button type="button" className="linkbtn" aria-label="Remove payslip" onClick={async () => (await act(() => hrApi.removeJobPayslip(j.id, p.index))) && qc.invalidateQueries({ queryKey: ['hr', 'onboarding'] })}>
              <Trash2 size={12} />
            </button>
          )}
        </span>
      ))}
      {!locked && j.payslips.length < 6 && (
        <label className="btn bg sm" style={{ cursor: 'pointer' }}>
          <Upload size={13} /> {busy ? 'Uploading…' : 'Add payslip'}
          <input
            type="file"
            hidden
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setBusy(true);
              await act(() => hrApi.uploadJobPayslip(j.id, f));
              setBusy(false);
              qc.invalidateQueries({ queryKey: ['hr', 'onboarding'] });
            }}
          />
        </label>
      )}
    </div>
  );
}

function JobForm({ d, job, onClose }: { d: HrOnboarding; job: JobItem | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState<Rec>(() =>
    job ? { ...EMPTY_JOB, ...Object.fromEntries(Object.entries(job).map(([k, x]) => [k, typeof x === 'number' ? String(x) : (x as string | boolean)])) } : { ...EMPTY_JOB, ctcCur: CUR_BY[d.country] ?? 'AUD' }
  );
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, val: string | boolean) => setV((o) => ({ ...o, [k]: val }));
  const ctc = Number(v.ctc);
  const gross = Number(v.gross);
  const save = async () => {
    setErr(null);
    try {
      const r = job ? await hrApi.updateJob(job.id, v) : await hrApi.addJob(v);
      toast.success(r.message);
      qc.invalidateQueries({ queryKey: ['hr'] });
      onClose();
    } catch (e) {
      setErr(apiErrorMessage(e));
    }
  };
  return (
    <div style={{ padding: 14, borderRadius: 12, border: '1px solid var(--brand)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <b style={{ fontWeight: 500 }}>{job ? 'Edit job' : 'Add a job'}</b>
      <Row2>
        <Txt label="Company or organisation" k="company" v={v} set={set} />
        <Txt label="Company website (if any)" k="website" v={v} set={set} />
        <Txt label="Your job title" k="title" v={v} set={set} />
        <Txt label="City and country" k="location" v={v} set={set} />
        <Txt label="Start month" k="fromYm" type="month" v={v} set={set} />
        {!v.current && <Txt label="End month" k="toYm" type="month" v={v} set={set} />}
      </Row2>
      <label style={{ display: 'flex', gap: 8 }}>
        <input type="checkbox" checked={!!v.current} onChange={(e) => set('current', e.target.checked)} /> I still work here
      </label>
      <Txt label="Reason for leaving" k="leaving" v={v} set={set} placeholder={v.current ? 'Why you’re leaving, or “Still employed”' : ''} />
      <Row2>
        <Field label="Currency">
          <select className="inp" value={String(v.ctcCur)} onChange={(e) => set('ctcCur', e.target.value)}>
            {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Txt label="CTC, cost to company (a year)" k="ctc" type="number" v={v} set={set} />
        <Txt label="Gross salary (a month)" k="gross" type="number" v={v} set={set} />
      </Row2>
      {ctc > 0 && gross > 0 && (
        <span className="muted" style={{ fontSize: 12.5 }}>
          CTC {v.ctcCur} {ctc.toLocaleString()} a year ({Math.round(ctc / 12).toLocaleString()} a month) · Gross {gross.toLocaleString()} a month ({(gross * 12).toLocaleString()} a year)
        </span>
      )}
      <b style={{ fontWeight: 500, marginTop: 4 }}>Verification person</b>
      <Row2>
        <Txt label="Their name" k="refName" v={v} set={set} />
        <Txt label="Their job title and relationship to you" k="refRole" v={v} set={set} />
        <Txt label="Their phone" k="refPhone" v={v} set={set} />
        <Txt label="Their email" k="refEmail" type="email" v={v} set={set} />
      </Row2>
      <span className="muted" style={{ fontSize: 12.5 }}>After saving, upload your payslips on the job card. Your most recent job needs your last 3 payslips.</span>
      <Err>{err}</Err>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn bp" onClick={save}>{job ? 'Save job' : 'Add job'}</button>
        <button type="button" className="btn bg" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
