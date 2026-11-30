import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrAdminApi, type HrSettings } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Field, Row2, RowItem, Rows, Section, act } from '@/components/hr/ui';
import { COUNTRY_NAMES, nice } from '@/lib/hrFormat';

const FIELDS: [keyof HrSettings, string, string?][] = [
  ['employerName', 'Employer name'],
  ['abn', 'ABN'],
  ['email', 'People / HR email'],
  ['address', 'Address'],
  ['phone', 'HR phone'],
  ['signatoryName', 'Letter signatory name', 'Signs appointment letters'],
  ['signatoryTitle', 'Signatory title', 'For example, Director'],
  ['payrollContact', 'Payroll contact', 'Shown on payslips: “Questions? Contact …”'],
  ['superFund', 'Default super fund'],
  ['superRate', 'Super rate (%)'],
  ['fortnightAnchor', 'A fortnightly payday', 'Any past or future Thursday payday; others follow every 14 days'],
  ['defaultAward', 'Default award (Australia)'],
  ['defaultAuLocation', 'Default work location (Australia)'],
];

export function HrSettingsTab() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Company />
      <Holidays />
    </div>
  );
}

function Company() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr-admin', 'settings'], queryFn: hrAdminApi.settings });
  const [v, setV] = useState<Record<string, string> | null>(null);
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const cur = v ?? Object.fromEntries(Object.entries(q.data.settings).map(([k, x]) => [k, String(x)]));
  return (
    <Section title="Company details" sub="Used on letters, payslips and the employee portal.">
      <Row2>
        {FIELDS.map(([k, label, hint]) => (
          <Field key={k} label={label} hint={hint}>
            <input className="inp" type={k === 'fortnightAnchor' ? 'date' : k === 'superRate' ? 'number' : 'text'} value={cur[k] ?? ''} onChange={(e) => setV({ ...cur, [k]: e.target.value })} />
          </Field>
        ))}
      </Row2>
      <div style={{ marginTop: 12 }}>
        <button type="button" className="btn bp" disabled={!v} onClick={async () => { if (await act(() => hrAdminApi.saveSettings(cur as unknown as Partial<HrSettings>))) { setV(null); qc.invalidateQueries({ queryKey: ['hr-admin', 'settings'] }); } }}>
          Save details
        </button>
      </div>
    </Section>
  );
}

function Holidays() {
  const qc = useQueryClient();
  const [c, setC] = useState('AU');
  const q = useQuery({ queryKey: ['hr-admin', 'holidays', c], queryFn: () => hrAdminApi.holidays(c) });
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['hr-admin', 'holidays', c] });
  return (
    <Section
      title="Public holidays"
      sub="The built-in calendar for each country, plus your own additions. Hidden holidays aren’t counted for rosters, leave or pay."
      right={
        <select className="inp" value={c} onChange={(e) => setC(e.target.value)}>
          {Object.entries(COUNTRY_NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
        </select>
      }
    >
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
        <Field label="Date"><input className="inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Holiday name" style={{ flex: 1, minWidth: 200 }}><input className="inp" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button type="button" className="btn bp" onClick={async () => { if (await act(() => hrAdminApi.addHoliday(c, { date, name }))) { setDate(''); setName(''); refresh(); } }}>Add holiday</button>
      </div>
      {q.isLoading ? (
        <LoadingBlock />
      ) : !q.data ? null : q.data.builtIn.length + q.data.added.length === 0 ? (
        <Empty>No holidays for this country yet.</Empty>
      ) : (
        <Rows>
          {[...q.data.builtIn, ...q.data.added]
            .sort((a, b) => a.date.localeCompare(b.date))
            .map((h) => (
              <RowItem key={h.date + h.name} style={{ opacity: h.hidden ? 0.5 : 1 }}>
                <span style={{ width: 140 }}>{nice(h.date)}</span>
                <span style={{ flex: 1 }}>{h.name} {h.substitute && <Chip>substitute</Chip>} {!h.builtIn && <Chip tone="info">Added</Chip>} {h.hidden && <Chip>Hidden</Chip>}</span>
                {'id' in h ? (
                  <button type="button" className="btn bg sm" onClick={async () => (await act(() => hrAdminApi.removeHoliday((h as { id: string }).id))) && refresh()}>Remove</button>
                ) : (
                  <button type="button" className="btn bg sm" onClick={async () => (await act(() => hrAdminApi.toggleHoliday(c, { date: h.date, name: h.name, action: h.hidden ? 'show' : 'hide' }))) && refresh()}>
                    {h.hidden ? 'Restore' : 'Hide'}
                  </button>
                )}
              </RowItem>
            ))}
        </Rows>
      )}
    </Section>
  );
}
