import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi, fileUrl, openFile, type InterviewItem, type PolicyItem } from '@/api/hr';
import { LoadingBlock, ErrorState } from '@/components/shared/states';
import { Chip, Empty, Err, PageHead, RowItem, Rows, Section, act } from '@/components/hr/ui';
import { nice, short } from '@/lib/hrFormat';

export default function HrPoliciesPage() {
  const q = useQuery({ queryKey: ['hr', 'policies'], queryFn: hrApi.policies });
  if (q.isLoading) return <div className="ec-page"><LoadingBlock /></div>;
  if (q.isError || !q.data) return <div className="ec-page"><ErrorState onRetry={() => q.refetch()} /></div>;
  const waiting = q.data.policies.filter((p) => !p.done).length;
  return (
    <div className="ec-page">
      <PageHead eyebrow="Eloma Group" title="Company policies" sub="Read and acknowledge Eloma Group’s policies." />
      <Section title="Policies" sub={waiting ? `${waiting} waiting for you` : q.data.policies.length ? 'All done' : ''}>
        {q.data.policies.length === 0 ? (
          <Empty>HR hasn’t added any policies yet.</Empty>
        ) : (
          <Rows>
            {q.data.policies.map((p) => (
              <PolicyRow key={p.id} p={p} name={q.data.name} />
            ))}
          </Rows>
        )}
      </Section>
      <Section title="Interview recordings" sub="Recordings of your interview calls, shared by HR. Watch only, can’t be downloaded.">
        {q.data.interviews.length === 0 ? (
          <Empty>No interview recordings have been shared with you yet. When HR uploads a recording of your interview call, it appears here.</Empty>
        ) : (
          <div style={{ display: 'grid', gap: 16 }}>
            {q.data.interviews.map((v) => (
              <Video key={v.id} v={v} />
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

function PolicyRow({ p, name }: { p: PolicyItem; name: string }) {
  const qc = useQueryClient();
  const [signing, setSigning] = useState(false);
  const [agree, setAgree] = useState(false);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['hr'] });
  return (
    <RowItem style={{ alignItems: 'flex-start' }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b style={{ fontWeight: 500 }}>{p.name}</b>
          {p.requiresSignature && <Chip tone="violet">Signature required</Chip>}
        </div>
        <div className="muted" style={{ fontSize: 12.5 }}>
          {p.version}
          {p.signedName && ` · signed as ${p.signedName}`}
          {p.hasFile && (
            <>
              {' · '}
              <button type="button" className="linkbtn" style={{ color: 'var(--gT)', fontSize: 12.5 }} onClick={() => openFile(hrApi.policyFilePath(p.id))}>
                View document
              </button>
            </>
          )}
        </div>
        {signing && (
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 520 }}>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              {p.hasFile ? 'Open and read the document before signing.' : 'HR hasn’t attached the document file yet. Ask HR for a copy before signing.'}
            </p>
            <label style={{ display: 'flex', gap: 8, fontSize: 13.5 }}>
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              I have read the {p.name} ({p.version}) and agree to be bound by it.
            </label>
            <input className="inp" placeholder={`Type your full name: ${name}`} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <Err>{err}</Err>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn bp sm"
                onClick={async () => {
                  setErr(null);
                  if (!agree) return setErr('Tick the box to confirm you’ve read and agree to it.');
                  if (typed.trim().replace(/\s+/g, ' ').toLowerCase() !== name.toLowerCase()) return setErr(`Type your full name exactly: ${name}.`);
                  if (await act(() => hrApi.ackPolicy(p.id, { agree, name: typed }))) {
                    setSigning(false);
                    done();
                  }
                }}
              >
                Sign
              </button>
              <button type="button" className="btn bg sm" onClick={() => setSigning(false)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      {p.done ? (
        <Chip tone="ok">{p.requiresSignature ? `Signed ${short(p.at?.slice(0, 10))}` : 'Acknowledged'}</Chip>
      ) : p.requiresSignature ? (
        !signing && <button type="button" className="btn bp sm" onClick={() => setSigning(true)}>Read and sign</button>
      ) : (
        <button type="button" className="btn bp sm" onClick={async () => (await act(() => hrApi.ackPolicy(p.id))) && done()}>Acknowledge</button>
      )}
    </RowItem>
  );
}

/** Watch-only player: the video is fetched with your login and never offered as a download. */
function Video({ v }: { v: InterviewItem }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let url: string | null = null;
    let live = true;
    fileUrl(hrApi.interviewVideoPath(v.id))
      .then((u) => {
        url = u;
        if (live) setSrc(u);
      })
      .catch(() => live && setErr(true));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [v.id]);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
        <b style={{ fontWeight: 500 }}>{v.title}</b>
        <Chip>View only</Chip>
      </div>
      <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{nice(v.date)}{v.note ? ` · ${v.note}` : ''}</div>
      {err ? (
        <Empty>Couldn’t load this recording. Try again later.</Empty>
      ) : src ? (
        <video
          src={src}
          controls
          controlsList="nodownload noremoteplayback"
          disablePictureInPicture
          disableRemotePlayback
          onContextMenu={(e) => e.preventDefault()}
          style={{ width: '100%', maxWidth: 720, borderRadius: 12, background: '#000' }}
        />
      ) : (
        <LoadingBlock label="Loading recording…" />
      )}
    </div>
  );
}
