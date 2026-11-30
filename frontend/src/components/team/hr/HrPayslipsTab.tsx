import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Eye } from 'lucide-react';
import { apiErrorMessage } from '@/api/client';
import { hrAdminApi, openFile, type Payslip } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Err, Field, Row2, Section, act, useConfirm } from '@/components/hr/ui';
import { money, nice, range } from '@/lib/hrFormat';
import { PersonSelect, usePeople } from './shared';

export function HrPayslipsTab() {
  const people = usePeople();
  const [picked, setPicked] = useState('');
  const list = people.data ?? [];
  const id = picked || list[0]?.employeeId || '';
  if (people.isLoading) return <LoadingBlock />;
  if (!list.length) return <Section><Empty>No team members yet.</Empty></Section>;
  return (
    <Section
      title="Payslips"
      sub="Automatic payslips are worked out from attendance, roster and approved leave. Save a draft, adjust any figure, then publish it. Manual payslips are entered by hand. Employees only see published payslips (plus an estimate of the current period)."
    >
      <PersonSelect value={id} people={list} onChange={setPicked} />
      <Slips key={id} employeeId={id} />
    </Section>
  );
}

function Slips({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr-admin', 'payslips', employeeId], queryFn: () => hrAdminApi.payslips(employeeId) });
  const [editing, setEditing] = useState<Payslip | 'new' | null>(null);
  const { ask, el } = useConfirm();
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-admin', 'payslips', employeeId] });
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const d = q.data;
  const m = (n: number, cur: string) => money(n, cur, d.country);
  return (
    <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
      {el}
      <div className="muted" style={{ fontSize: 13 }}>
        Pay mode: <b style={{ color: 'var(--fg)' }}>{d.payMode === 'AUTO' ? 'Automatic' : 'Manual'}</b> (change it in New starters → Employment record).
      </div>
      <div>
        <h3 className="disp" style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 600 }}>Saved payslips</h3>
        {d.stored.length === 0 ? (
          <Empty>No payslips saved yet.</Empty>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead><tr><th>Pay date</th><th>Period</th><th>Gross</th><th>Tax</th><th>Net</th><th>Status</th><th /></tr></thead>
              <tbody>
                {d.stored.map((s) => (
                  <tr key={s.id}>
                    <td>{nice(s.payDate)}</td>
                    <td>{range(s.periodFrom, s.periodTo)}</td>
                    <td>{m(s.gross, s.currency)}</td>
                    <td>{m(s.tax, s.currency)}</td>
                    <td><b>{m(s.net, s.currency)}</b></td>
                    <td>
                      {s.status === 'PUBLISHED' ? <Chip tone="ok">Published</Chip> : <Chip tone="warn">Draft</Chip>} <Chip>{s.source === 'AUTO' ? 'Auto' : 'Manual'}</Chip>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {s.status === 'DRAFT' ? (
                          <>
                            <button type="button" className="btn bp sm" onClick={async () => (await act(() => hrAdminApi.publishPayslip(s.id!, true))) && refresh()}>Publish</button>
                            <button type="button" className="btn bg sm" onClick={() => setEditing(s)}>Edit</button>
                            <button type="button" className="btn bg sm" onClick={() => ask('Remove this draft?', async () => (await act(() => hrAdminApi.removePayslip(s.id!))) && refresh(), { label: 'Remove' })}>Remove</button>
                          </>
                        ) : (
                          <button type="button" className="btn bg sm" onClick={async () => (await act(() => hrAdminApi.publishPayslip(s.id!, false))) && refresh()}>Unpublish</button>
                        )}
                        <label className="btn bg sm" style={{ cursor: 'pointer' }} title="Attach a PDF payslip">
                          <FileUp size={13} /> PDF
                          <input type="file" hidden accept="application/pdf" onChange={async (e) => { const f = e.target.files?.[0]; if (f && (await act(() => hrAdminApi.uploadPayslipFile(s.id!, f)))) refresh(); }} />
                        </label>
                        {s.hasFile && <button type="button" className="btn bg sm" onClick={() => openFile(hrAdminApi.payslipFilePath(s.id!))}><Eye size={13} /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing ? (
        <SlipForm employeeId={employeeId} slip={editing === 'new' ? null : editing} country={d.country} onDone={() => { setEditing(null); refresh(); }} />
      ) : (
        <div><button type="button" className="btn bg" onClick={() => setEditing('new')}>Add a payslip by hand</button></div>
      )}
      {d.auto.length > 0 && (
        <div>
          <h3 className="disp" style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600 }}>Automatic figures</h3>
          <p className="muted" style={{ margin: '0 0 8px', fontSize: 12.5 }}>Worked out from the employment record, attendance and leave. Save one as a draft to check and publish it.</p>
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl" style={{ width: '100%' }}>
              <thead><tr><th>Pay date</th><th>Period</th><th>Gross</th><th>Tax</th><th>Net</th><th /></tr></thead>
              <tbody>
                {d.auto.map((s) => (
                  <tr key={s.periodKey}>
                    <td>{nice(s.payDate)}</td>
                    <td>{range(s.periodFrom, s.periodTo)}</td>
                    <td>{m(s.gross, s.currency)}</td>
                    <td>{m(s.tax, s.currency)}</td>
                    <td>{m(s.net, s.currency)}</td>
                    <td><button type="button" className="btn bg sm" onClick={async () => (await act(() => hrAdminApi.generatePayslip(employeeId, s.periodKey))) && refresh()}>Save as draft</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function SlipForm({ employeeId, slip, country, onDone }: { employeeId: string; slip: Payslip | null; country: string; onDone: () => void }) {
  const [v, setV] = useState<Record<string, string>>({
    payDate: slip?.payDate ?? '',
    periodFrom: slip?.periodFrom ?? '',
    periodTo: slip?.periodTo ?? '',
    currency: slip?.currency ?? (country === 'IN' ? 'INR' : 'AUD'),
    gross: slip ? String(slip.gross) : '',
    tax: slip ? String(slip.tax) : '0',
    super: slip ? String(slip.super) : '0',
    deductions: slip ? String(slip.deductions) : '0',
    net: slip ? String(slip.net) : '',
    note: typeof slip?.data.note === 'string' ? slip.data.note : '',
  });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, val: string) => setV((o) => ({ ...o, [k]: val }));
  const autoNet = Math.round(((Number(v.gross) || 0) - (Number(v.tax) || 0) - (Number(v.deductions) || 0)) * 100) / 100;
  const save = async () => {
    setErr(null);
    try {
      const body = { ...v, net: v.net === '' ? undefined : v.net };
      if (slip) await hrAdminApi.updatePayslip(slip.id!, body);
      else await hrAdminApi.manualPayslip(employeeId, body);
      onDone();
    } catch (e) {
      setErr(apiErrorMessage(e));
    }
  };
  return (
    <div style={{ padding: 14, borderRadius: 12, border: '1px solid var(--brand)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <b style={{ fontWeight: 500 }}>{slip ? `Edit payslip · ${range(slip.periodFrom, slip.periodTo)}` : 'Add a payslip by hand'}</b>
      <Row2>
        {!slip && <Field label="Pay date"><input className="inp" type="date" value={v.payDate} onChange={(e) => set('payDate', e.target.value)} /></Field>}
        {!slip && <Field label="Period from"><input className="inp" type="date" value={v.periodFrom} onChange={(e) => set('periodFrom', e.target.value)} /></Field>}
        {!slip && <Field label="Period to"><input className="inp" type="date" value={v.periodTo} onChange={(e) => set('periodTo', e.target.value)} /></Field>}
        {!slip && (
          <Field label="Currency">
            <select className="inp" value={v.currency} onChange={(e) => set('currency', e.target.value)}>
              {['AUD', 'INR', 'NZD', 'PHP', 'GBP', 'USD', 'LKR', 'NPR'].map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
        )}
        <Field label="Gross"><input className="inp" type="number" min={0} step={0.01} value={v.gross} onChange={(e) => set('gross', e.target.value)} /></Field>
        <Field label="Tax withheld"><input className="inp" type="number" min={0} step={0.01} value={v.tax} onChange={(e) => set('tax', e.target.value)} /></Field>
        <Field label="Other deductions"><input className="inp" type="number" min={0} step={0.01} value={v.deductions} onChange={(e) => set('deductions', e.target.value)} /></Field>
        <Field label="Super (employer)"><input className="inp" type="number" min={0} step={0.01} value={v.super} onChange={(e) => set('super', e.target.value)} /></Field>
        <Field label="Net pay" hint={`Leave blank to use gross − tax − deductions (${autoNet})`}><input className="inp" type="number" min={0} step={0.01} value={v.net} onChange={(e) => set('net', e.target.value)} /></Field>
      </Row2>
      <Field label="Note for the employee (optional)"><input className="inp" maxLength={500} value={v.note} onChange={(e) => set('note', e.target.value)} /></Field>
      <Err>{err}</Err>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn bp" onClick={save}>Save draft</button>
        <button type="button" className="btn bg" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}
