import type { EmployerInfo, LetterContent } from '@/api/hr';
import { longNoDay } from '@/lib/hrFormat';

/** The letter of appointment as a paper-style page. */
export function LetterView({ c, employer, issuedAt, signed }: { c: LetterContent; employer: EmployerInfo; issuedAt: string; signed?: { name: string; at: string } | null }) {
  return (
    <article
      style={{
        background: '#fff',
        color: '#121a24',
        borderRadius: 14,
        padding: 'clamp(18px, 4vw, 40px)',
        boxShadow: '0 8px 24px rgba(16,34,53,.12)',
        fontSize: 14,
        lineHeight: 1.6,
        maxWidth: 760,
      }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', borderBottom: '2px solid #1d8f6a', paddingBottom: 12, marginBottom: 18 }}>
        <div>
          <b style={{ letterSpacing: '.08em' }}>{employer.name.toUpperCase()}</b>
          <div style={{ fontSize: 12, color: '#5d6874' }}>
            {employer.address}
            {employer.abn && <><br />ABN {employer.abn}</>}
            <br />
            {employer.email}
          </div>
        </div>
        <div style={{ textAlign: 'right', fontSize: 12, color: '#5d6874' }}>
          {longNoDay(issuedAt.slice(0, 10))}
          <br />
          Private and confidential
        </div>
      </header>
      <p>Dear {c.first},</p>
      <h2 style={{ fontSize: 20, margin: '8px 0 10px' }}>Letter of appointment</h2>
      <p>{c.intro}</p>
      <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 190px) 1fr', gap: '6px 16px', margin: '16px 0' }}>
        {c.rows.map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt style={{ color: '#5d6874', fontWeight: 500 }}>{k}</dt>
            <dd style={{ margin: 0 }}>{v}</dd>
          </div>
        ))}
      </dl>
      {c.paras.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      <p style={{ whiteSpace: 'pre-line', marginTop: 18 }}>{c.closing.join('\n')}</p>
      {signed && (
        <div style={{ marginTop: 18, padding: 12, borderRadius: 10, background: '#e9f6f1', color: '#1d8f6a' }}>
          <b>Accepted by {signed.name}</b>
          <div style={{ fontSize: 13 }}>
            Signed electronically on {new Date(signed.at).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne', dateStyle: 'long', timeStyle: 'short' })} (Melbourne time)
          </div>
        </div>
      )}
    </article>
  );
}
