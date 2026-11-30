import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { hrApi } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Err, PageHead, Section, act } from '@/components/hr/ui';
import { LetterView } from '@/components/hr/LetterView';
import { letterPdf } from '@/lib/hrPdf';

export default function HrLettersPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr', 'letter'], queryFn: hrApi.letter });
  const [agree, setAgree] = useState(false);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  if (q.isLoading) return <div className="ec-page"><LoadingBlock /></div>;
  if (q.isError || !q.data) return <div className="ec-page"><ErrorState onRetry={() => q.refetch()} /></div>;
  const L = q.data.letter;
  const employer = q.data.employer;
  const signed = L?.signedAt && L.signedName ? { name: L.signedName, at: L.signedAt } : null;
  const download = () => L && employer && letterPdf(L.content, L.snapshot, employer, L.issuedAt, signed).catch(() => toast.error('Could not create the PDF'));

  return (
    <div className="ec-page">
      <PageHead eyebrow="Employment" title="Appointment letters" sub="Read your letter of appointment, then sign to accept it." />
      {!L || !employer ? (
        <Section>
          <Empty>Your appointment letter hasn’t been issued yet. HR will issue it here, and you’ll be able to read and sign it.</Empty>
        </Section>
      ) : (
        <>
          <LetterView c={L.content} employer={employer} issuedAt={L.issuedAt} signed={signed} />
          <Section style={{ maxWidth: 760 }}>
            {signed ? (
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip tone="ok">Accepted</Chip>
                <span className="muted" style={{ flex: 1 }}>HR has been notified. Keep a copy for your records.</span>
                <button type="button" className="btn bg" onClick={download}><Download size={15} /> Download signed letter</button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', gap: 8, fontSize: 14 }}>
                  <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                  I have read this letter{L.snapshot.country === 'AU' ? ' and the Fair Work Information Statement' : ''}, and I accept the offer on these terms.
                </label>
                <input className="inp" placeholder={L.snapshot.name} value={name} onChange={(e) => setName(e.target.value)} aria-label="Type your full name to sign" />
                <Err>{err}</Err>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn bp"
                    onClick={async () => {
                      setErr(null);
                      if (!agree) return setErr('Tick the box to confirm you’ve read and accept the letter.');
                      if (name.trim().replace(/\s+/g, ' ').toLowerCase() !== L.snapshot.name.trim().replace(/\s+/g, ' ').toLowerCase()) return setErr(`Type your name exactly as it appears on the letter: ${L.snapshot.name}.`);
                      if (await act(() => hrApi.acceptLetter({ agree, name }))) qc.invalidateQueries({ queryKey: ['hr', 'letter'] });
                    }}
                  >
                    Sign and accept
                  </button>
                  <button type="button" className="btn bg" onClick={download}><Download size={15} /> Download letter</button>
                </div>
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
