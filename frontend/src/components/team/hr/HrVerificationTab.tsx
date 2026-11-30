import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hrAdminApi, openFile } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, RowItem, Rows, Section, Segs } from '@/components/hr/ui';
import { hrNote, vChip } from '@/components/hr/verify';
import { VerifyActions } from './shared';

type F = 'pending' | 'failed' | 'cleared' | 'all';

export function HrVerificationTab({ openPerson }: { openPerson: (employeeId: string) => void }) {
  const q = useQuery({ queryKey: ['hr-admin', 'verification'], queryFn: hrAdminApi.verification });
  const [f, setF] = useState<F>('pending');
  const [s, setS] = useState('');
  if (q.isLoading) return <LoadingBlock />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => q.refetch()} />;
  const t = s.trim().toLowerCase();
  const rows = q.data
    .filter((r) => (f === 'pending' ? r.status === 'PENDING' : f === 'failed' ? r.status === 'FAILED' : f === 'cleared' ? r.status === 'VERIFIED' || r.status === 'OVERRIDE' : true))
    .filter((r) => !t || `${r.name} ${r.title}`.toLowerCase().includes(t));
  return (
    <Section
      title="Verification"
      sub={`Every document and reference check across all new starters · ${rows.length} of ${q.data.length}`}
      right={
        <>
          <Segs<F> value={f} onChange={setF} options={[{ value: 'pending', label: 'Waiting for you' }, { value: 'failed', label: 'Failed' }, { value: 'cleared', label: 'Cleared' }, { value: 'all', label: 'All' }]} />
          <input className="inp" style={{ width: 220 }} placeholder="Search by name or item" value={s} onChange={(e) => setS(e.target.value)} />
        </>
      }
    >
      {rows.length === 0 ? (
        <Empty>{f === 'pending' ? 'Nothing is waiting for your check.' : 'Nothing here.'}</Empty>
      ) : (
        <Rows>
          {rows.map((r) => (
            <RowItem key={r.type + r.id} style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1, minWidth: 220 }}>
                <div>
                  {r.title} ·{' '}
                  <button type="button" className="linkbtn" style={{ color: 'var(--gT)' }} onClick={() => openPerson(r.employeeId)}>
                    {r.name}
                  </button>
                </div>
                {r.doc && (
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {r.doc.hasFile ? (
                      <button type="button" className="linkbtn" style={{ color: 'var(--gT)', fontSize: 12.5 }} onClick={() => openFile(hrAdminApi.docFilePath(r.id))}>
                        Open file
                      </button>
                    ) : (
                      'No file uploaded'
                    )}
                    {r.doc.kind === 'aadhaar' && r.doc.meta.last4 && ` · ends ${r.doc.meta.last4}${r.doc.meta.consent ? '' : ' · no consent'}`}
                    {r.doc.kind === 'pan' && ' · Check with Verify Your PAN'}
                  </div>
                )}
                {r.job && (
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    Referee: {r.job.refName}, {r.job.refRole} · {r.job.refPhone} · {r.job.refEmail}
                    {!r.consent && <> · <Chip tone="warn">no consent yet</Chip></>}
                  </div>
                )}
                {hrNote({ status: r.status, ...(r.doc ?? r.job!) })}
              </div>
              {vChip(r.status)}
              <VerifyActions
                type={r.type}
                id={r.id}
                status={r.status}
                verifyLabel={r.type === 'job' ? 'Mark reference checked' : r.doc?.kind === 'aadhaar' ? 'Mark verified (QR scanned)' : 'Mark verified'}
                disabledReason={r.type === 'job' && !r.consent ? 'Waiting for the employee’s consent' : null}
              />
            </RowItem>
          ))}
        </Rows>
      )}
    </Section>
  );
}
