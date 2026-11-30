import type { DocReqItem, DocState, JobItem } from '@/api/hr';
import { diffDays, short, today } from '@/lib/hrFormat';
import { Chip } from './ui';

/** Status chip for a required document. */
export function docStateChip(r: DocReqItem) {
  const d = r.doc;
  const t = today();
  if (d?.status === 'OVERRIDE') return <Chip tone="ok">Cleared by HR</Chip>;
  if (d?.status === 'FAILED') return <Chip tone="red">Verification failed · resubmit</Chip>;
  if (d?.status === 'VERIFIED') return <Chip tone="ok">Verified by HR</Chip>;
  if (d?.hasFile) return <Chip>Uploaded · waiting for HR</Chip>;
  if (r.due && t > r.due) return <Chip tone="red">Overdue · was due {short(r.due)}</Chip>;
  if (r.due) return <Chip tone="warn">Due {short(r.due)} · {diffDays(t, r.due)} days left</Chip>;
  return <Chip tone="warn">Needed now</Chip>;
}

type V = Pick<DocState, 'status' | 'verifiedAt' | 'failReason' | 'failedAt' | 'overrideNote' | 'overrideAt' | 'resubmittedAt' | 'prevFailReason'>;

/** What the employee sees about HR's check. */
export function VerifyBox({ v, onFix }: { v: V | null | undefined; onFix?: () => void }) {
  if (!v) return null;
  if (v.status === 'FAILED') {
    return (
      <div style={{ padding: '10px 12px', borderRadius: 10, background: 'rgba(255,90,110,.1)', color: 'var(--rT)', fontSize: 13, marginTop: 8 }}>
        HR couldn’t verify this ({short(v.failedAt?.slice(0, 10))}). Reason: {v.failReason}
        {onFix && (
          <>
            {' '}
            <button type="button" className="linkbtn" style={{ color: 'var(--rT)', textDecoration: 'underline' }} onClick={onFix}>Fix and resubmit</button>
          </>
        )}
      </div>
    );
  }
  if (v.status === 'OVERRIDE') return <div style={{ color: 'var(--gT)', fontSize: 13, marginTop: 6 }}>Cleared by HR on {short(v.overrideAt?.slice(0, 10))}. {v.overrideNote}</div>;
  if (v.status === 'VERIFIED') return <div style={{ color: 'var(--gT)', fontSize: 13, marginTop: 6 }}>✓ Verified by HR on {short(v.verifiedAt?.slice(0, 10))}</div>;
  if (v.resubmittedAt) return <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Resubmitted {short(v.resubmittedAt.slice(0, 10))} · waiting for HR to check again</div>;
  return null;
}

/** HR-side hint under an item. */
export function hrNote(v: { status: string; failReason: string | null; overrideNote: string | null; resubmittedAt: string | null; prevFailReason: string | null }) {
  if (v.status === 'FAILED') return <div style={{ color: 'var(--rT)', fontSize: 12.5 }}>Failed: {v.failReason}</div>;
  if (v.status === 'OVERRIDE') return <div className="muted" style={{ fontSize: 12.5 }}>Override: {v.overrideNote}{v.failReason ? ` (had failed: ${v.failReason})` : ''}</div>;
  if (v.resubmittedAt) return <div style={{ color: 'var(--wT)', fontSize: 12.5 }}>Resubmitted {short(v.resubmittedAt.slice(0, 10))} after failing: {v.prevFailReason}</div>;
  return null;
}

export const vChip = (status: string, pending = 'Waiting for check') =>
  status === 'OVERRIDE' ? <Chip tone="ok">Cleared by HR (override)</Chip> : status === 'VERIFIED' ? <Chip tone="ok">Verified by HR</Chip> : status === 'FAILED' ? <Chip tone="red">Verification failed</Chip> : <Chip>{pending}</Chip>;

const ym = (s: string) => {
  const [y, m] = s.split('-').map(Number);
  return y * 12 + m - 1;
};
/** "3 years 2 months" across jobs, overlaps counted once. */
export function totalExp(jobs: Pick<JobItem, 'fromYm' | 'toYm' | 'current'>[]) {
  const now = today().slice(0, 7);
  const spans = jobs
    .filter((j) => j.fromYm)
    .map((j) => [ym(j.fromYm), ym(j.current ? now : j.toYm || now)] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  let months = 0;
  let cur: [number, number] | null = null;
  let overlap = false;
  for (const s of spans) {
    if (!cur) cur = [...s];
    else if (s[0] <= cur[1]) {
      overlap = true;
      cur[1] = Math.max(cur[1], s[1]);
    } else {
      months += cur[1] - cur[0] + 1;
      cur = [...s];
    }
  }
  if (cur) months += cur[1] - cur[0] + 1;
  return { text: `${Math.floor(months / 12)} years ${months % 12} months`, overlap };
}
export const duration = (from: string, to: string | null, current: boolean) => {
  const n = ym(current || !to ? today().slice(0, 7) : to) - ym(from) + 1;
  return `${Math.floor(n / 12) ? `${Math.floor(n / 12)} yr ` : ''}${n % 12} mo`;
};
export const ymLabel = (s: string | null) => {
  if (!s) return '';
  const [y, m] = s.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
};
