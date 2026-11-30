import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '@/api/client';
import { fileUrl, hrAdminApi, type InterviewItem } from '@/api/hr';
import { LoadingBlock } from '@/components/shared/states';
import { Empty, Err, Field, RowItem, Rows, Section, act, useConfirm } from '@/components/hr/ui';
import { nice, short, today } from '@/lib/hrFormat';
import { PersonSelect, usePeople } from './shared';

export function HrInterviewsTab() {
  const qc = useQueryClient();
  const people = usePeople();
  const [picked, setPicked] = useState('');
  const list = people.data ?? [];
  const id = picked || list[0]?.employeeId || '';
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const upload = async (file: File | undefined) => {
    if (!file || !id) return;
    setErr(null);
    if (file.size > 200 * 1024 * 1024) return setErr('That video is over 200 MB.');
    setPct(0);
    try {
      await hrAdminApi.uploadInterview(id, { file, title: title || 'Interview call', date, note }, setPct);
      await act(async () => ({ message: 'Recording uploaded and shared' }));
      setTitle('');
      setNote('');
      qc.invalidateQueries({ queryKey: ['hr-admin', 'interviews', id] });
    } catch (e) {
      setErr(apiErrorMessage(e));
    } finally {
      setPct(null);
    }
  };
  if (people.isLoading) return <LoadingBlock />;
  if (!list.length) return <Section><Empty>No team members yet.</Empty></Section>;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 14, alignItems: 'start' }}>
      <Section title="Upload a recording" sub="Each person can watch only their own recordings, and can’t download them.">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <PersonSelect value={id} people={list} onChange={setPicked} />
          <Field label="Title"><input className="inp" maxLength={100} placeholder="Interview call" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Interview date"><input className="inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Note for the employee (optional)"><input className="inp" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <label className="btn bp" style={{ justifyContent: 'center', cursor: pct === null ? 'pointer' : 'wait' }}>
            {pct === null ? 'Choose video and upload' : `Uploading… ${pct}%`}
            <input type="file" hidden accept="video/mp4,video/webm" disabled={pct !== null} onChange={(e) => upload(e.target.files?.[0])} />
          </label>
          <span className="muted" style={{ fontSize: 12 }}>MP4 or WebM up to 200 MB. Convert .mov files to MP4 first.</span>
          <Err>{err}</Err>
        </div>
      </Section>
      <Shared key={id} employeeId={id} />
    </div>
  );
}

function Shared({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['hr-admin', 'interviews', employeeId], queryFn: () => hrAdminApi.interviews(employeeId) });
  const { ask, el } = useConfirm();
  return (
    <Section title="Shared recordings" sub="What the selected person can watch">
      {el}
      {q.isLoading ? (
        <LoadingBlock />
      ) : !q.data?.length ? (
        <Empty>No recordings shared with this person yet.</Empty>
      ) : (
        <Rows>
          {q.data.map((v) => (
            <RowItem key={v.id} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div>
                  <b style={{ fontWeight: 500 }}>{v.title}</b>
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {nice(v.date)} · {(v.size / 1048576).toFixed(1)} MB{v.createdAt && ` · uploaded ${short(v.createdAt.slice(0, 10))}`}{v.note ? ` · ${v.note}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn bg sm"
                  onClick={() =>
                    ask('Remove this recording?', async () => (await act(() => hrAdminApi.removeInterview(v.id))) && qc.invalidateQueries({ queryKey: ['hr-admin', 'interviews', employeeId] }), {
                      description: 'The employee will no longer be able to watch it.',
                      label: 'Remove',
                    })
                  }
                >
                  Remove
                </button>
              </div>
              <AdminVideo v={v} />
            </RowItem>
          ))}
        </Rows>
      )}
    </Section>
  );
}

function AdminVideo({ v }: { v: InterviewItem }) {
  const [src, setSrc] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!show) return;
    let url: string | null = null;
    let live = true;
    fileUrl(hrAdminApi.interviewVideoPath(v.id)).then((u) => {
      url = u;
      if (live) setSrc(u);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [show, v.id]);
  if (!show) return <div><button type="button" className="btn bg sm" onClick={() => setShow(true)}>Play</button></div>;
  return src ? <video src={src} controls style={{ width: '100%', borderRadius: 12, background: '#000' }} /> : <LoadingBlock label="Loading video…" />;
}
