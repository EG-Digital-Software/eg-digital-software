import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrAdminApi, type HrPerson } from '@/api/hr';
import { Field, ReasonBox, act } from '@/components/hr/ui';

/** Every team member with their HR summary (admin). */
export function usePeople() {
  return useQuery({ queryKey: ['hr-admin', 'employees'], queryFn: hrAdminApi.employees });
}

export const personLabel = (p: HrPerson) => [p.name, p.empId, p.countryName, p.status].filter(Boolean).join(' · ');

export function PersonSelect({ value, onChange, people, label = 'Employee', allOption }: { value: string; onChange: (id: string) => void; people: HrPerson[]; label?: string; allOption?: string }) {
  return (
    <Field label={label} style={{ minWidth: 260 }}>
      <select className="inp" value={value} onChange={(e) => onChange(e.target.value)}>
        {!value && !allOption && <option value="">Choose…</option>}
        {allOption && <option value="__all">{allOption}</option>}
        {people.map((p) => (
          <option key={p.employeeId} value={p.employeeId}>
            {personLabel(p)}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Mark verified / Fail… / Override… / Reset / Undo for a document or reference check. */
export function VerifyActions({ type, id, status, verifyLabel = 'Mark verified', disabledReason }: { type: 'doc' | 'job'; id: string; status: string; verifyLabel?: string; disabledReason?: string | null }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'fail' | 'override' | null>(null);
  const run = async (action: 'verify' | 'fail' | 'override' | 'undo', note?: string) => {
    if (await act(() => hrAdminApi.decideItem(type, id, action, note))) {
      setMode(null);
      qc.invalidateQueries({ queryKey: ['hr-admin'] });
    }
  };
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      {status === 'PENDING' && (
        <>
          <button type="button" className="btn bp sm" disabled={!!disabledReason} title={disabledReason ?? undefined} onClick={() => run('verify')}>
            {verifyLabel}
          </button>
          <button type="button" className="btn bg sm" onClick={() => setMode('fail')}>Fail…</button>
        </>
      )}
      {status === 'FAILED' && (
        <>
          <button type="button" className="btn bp sm" onClick={() => setMode('override')}>Override…</button>
          <button type="button" className="btn bg sm" onClick={() => run('undo')}>Reset to pending</button>
        </>
      )}
      {(status === 'VERIFIED' || status === 'OVERRIDE') && (
        <button type="button" className="btn bg sm" onClick={() => run('undo')}>Undo</button>
      )}
      {mode && (
        <ReasonBox
          placeholder={mode === 'fail' ? 'Reason (the employee will see this)' : 'Why you’re clearing it (kept on record)'}
          confirmLabel={mode === 'fail' ? 'Mark as failed' : 'Override and clear'}
          onCancel={() => setMode(null)}
          onConfirm={(n) => run(mode, n)}
        />
      )}
    </div>
  );
}
