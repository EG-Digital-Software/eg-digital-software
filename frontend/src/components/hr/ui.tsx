import { useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage } from '@/api/client';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { monthLabel, shiftMonth } from '@/lib/hrFormat';

/** Shared building blocks for the HR pages (employee portal and admin Team tab). */

export function Section({ title, sub, right, children, style }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children?: ReactNode; style?: CSSProperties }) {
  return (
    <section className="glass up" style={{ padding: 20, ...style }}>
      {(title || right) && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ minWidth: 0 }}>
            {title && <h2 className="disp" style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{title}</h2>}
            {sub && <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>{sub}</div>}
          </div>
          {right && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

const VIOLET: CSSProperties = { background: 'rgba(139,108,255,.14)', color: '#b9a8ff', border: '1px solid rgba(139,108,255,.34)' };

export function Chip({ tone = 'ns', children, title }: { tone?: string; children: ReactNode; title?: string }) {
  const cls = tone === 'ok' ? 'c-ok' : tone === 'warn' || tone === 'amber' ? 'c-warn' : tone === 'red' ? 'c-red' : tone === 'info' ? 'c-info' : tone === 'violet' ? '' : 'c-ns';
  return (
    <span className={`chip ${cls}`} style={tone === 'violet' ? VIOLET : undefined} title={title}>
      {children}
    </span>
  );
}

export function Stat({ title, value, meta, tone, onClick }: { title: string; value: ReactNode; meta?: ReactNode; tone?: 'ok' | 'warn' | 'red' | 'faint'; onClick?: () => void }) {
  const color = tone === 'ok' ? 'var(--gT)' : tone === 'warn' ? 'var(--wT)' : tone === 'red' ? 'var(--rT)' : tone === 'faint' ? 'var(--mu)' : undefined;
  return (
    <div
      className="glass card"
      style={{ padding: 18, cursor: onClick ? 'pointer' : undefined }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => onClick && (e.key === 'Enter' || e.key === ' ') && onClick()}
    >
      <div className="eyebrow">{title}</div>
      <div className="disp stat" style={{ fontSize: 26, fontWeight: 600, marginTop: 8, color }}>{value}</div>
      {meta && <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>{meta}</div>}
    </div>
  );
}

export const Grid = ({ min = 200, children, style }: { min?: number; children: ReactNode; style?: CSSProperties }) => (
  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(min(${min}px, 100%), 1fr))`, gap: 14, ...style }}>{children}</div>
);

export function MonthNav({ ym, onChange }: { ym: string; onChange: (ym: string) => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <button type="button" className="btn bg sm" aria-label="Previous month" onClick={() => onChange(shiftMonth(ym, -1))}>
        <ChevronLeft size={15} />
      </button>
      <b style={{ fontWeight: 500, minWidth: 130, textAlign: 'center' }}>{monthLabel(ym)}</b>
      <button type="button" className="btn bg sm" aria-label="Next month" onClick={() => onChange(shiftMonth(ym, 1))}>
        <ChevronRight size={15} />
      </button>
    </div>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="muted" style={{ margin: 0, padding: '14px 0', fontSize: 13.5 }}>{children}</p>
);

export function Field({ label, children, hint, style }: { label: ReactNode; children: ReactNode; hint?: ReactNode; style?: CSSProperties }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, ...style }} className="muted">
      <span>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 12 }}>{hint}</span>}
    </label>
  );
}

export const Row2 = ({ children }: { children: ReactNode }) => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))', gap: 12 }}>{children}</div>
);

export const Segs = <T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) => (
  <div className="segs" style={{ display: 'inline-flex', gap: 4, padding: 4, borderRadius: 12, background: 'rgba(var(--w),.04)', flexWrap: 'wrap' }}>
    {options.map((o) => (
      <button key={o.value} type="button" className={`seg${o.value === value ? ' on' : ''}`} onClick={() => onChange(o.value)}>
        {o.label}
      </button>
    ))}
  </div>
);

export const Bar = ({ pct, tone }: { pct: number; tone?: string }) => (
  <div style={{ height: 6, borderRadius: 999, background: 'rgba(var(--w),.08)', overflow: 'hidden' }}>
    <div style={{ width: `${Math.max(0, Math.min(100, pct))}%`, height: '100%', background: tone === 'warn' ? 'var(--wT)' : 'var(--brand)', transition: 'width .3s' }} />
  </div>
);

export const Err = ({ children }: { children?: ReactNode }) =>
  children ? (
    <p role="alert" style={{ margin: 0, color: 'var(--rT)', fontSize: 13 }}>
      {children}
    </p>
  ) : null;

/** A confirm dialog driven by a promise-returning action. */
export function useConfirm() {
  const [state, setState] = useState<{ title: string; description?: string; label?: string; run: () => unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = (title: string, run: () => unknown, opts?: { description?: string; label?: string }) => setState({ title, run, ...opts });
  const el = (
    <ConfirmDialog
      open={!!state}
      onOpenChange={(v) => !v && setState(null)}
      title={state?.title ?? ''}
      description={state?.description}
      confirmLabel={state?.label ?? 'Confirm'}
      destructive
      loading={busy}
      onConfirm={async () => {
        if (!state) return;
        setBusy(true);
        try {
          await state.run();
        } finally {
          setBusy(false);
          setState(null);
        }
      }}
    />
  );
  return { ask, el };
}

/** Run an API call with toast feedback; returns true on success. */
export async function act(fn: () => Promise<{ message?: string } | unknown>, success?: string) {
  try {
    const r = (await fn()) as { message?: string } | undefined;
    const msg = success ?? (r && typeof r === 'object' && 'message' in r ? r.message : undefined);
    if (msg && msg !== 'OK') toast.success(msg);
    return true;
  } catch (e) {
    toast.error(apiErrorMessage(e));
    return false;
  }
}

/** Inline "reason" box used for fail / override / decline actions. */
export function ReasonBox({ placeholder, confirmLabel, onConfirm, onCancel }: { placeholder: string; confirmLabel: string; onConfirm: (note: string) => void; onCancel: () => void }) {
  const [v, setV] = useState('');
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 8, width: '100%' }}>
      <input className="inp" style={{ flex: '1 1 220px' }} maxLength={300} autoFocus placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} />
      <button type="button" className="btn bp sm" onClick={() => onConfirm(v.trim())}>
        {confirmLabel}
      </button>
      <button type="button" className="btn bg sm" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

export const PageHead = ({ eyebrow, title, sub, right }: { eyebrow: string; title: ReactNode; sub?: ReactNode; right?: ReactNode }) => (
  <div className="up" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
    <div>
      <div className="eyebrow">{eyebrow}</div>
      <h1 className="disp ec-h1">{title}</h1>
      {sub && <p className="muted" style={{ margin: 0, maxWidth: 620 }}>{sub}</p>}
    </div>
    {right && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{right}</div>}
  </div>
);

export const Rows = ({ children }: { children: ReactNode }) => <div style={{ display: 'flex', flexDirection: 'column' }}>{children}</div>;
export const RowItem = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderBottom: '1px solid rgba(var(--w),.06)', flexWrap: 'wrap', ...style }}>{children}</div>
);
