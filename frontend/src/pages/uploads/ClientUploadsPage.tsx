import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Eye, FileArchive, FileText, Film, Image as ImageIcon, Loader2, Search, Trash2, UploadCloud, X } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PageHeader } from '@/components/shared/misc';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState, ErrorState, LoadingBlock } from '@/components/shared/states';
import { clientUploadsApi, type ClientUploadFile } from '@/api/clientUploads';
import { useAuth } from '@/store/auth';
import { downloadFile, mediaUrl } from '@/lib/utils';
import { SmartImage } from '@/components/shared/SmartImage';
import { isImageLike } from '@/lib/heic';

type Portal = 'admin' | 'team';

type QueueItem = { key: string; name: string; size: number; percent: number; error?: string };

const errMsg = (e: unknown, fallback = 'Something went wrong') =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message ??
  (e instanceof Error && e.message ? e.message : fallback);

function fmtSize(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-AU', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

const isImage = (f: ClientUploadFile) => isImageLike(f.fileName, f.contentType);
const isVideo = (f: ClientUploadFile) => (f.contentType ?? '').startsWith('video/');
const isAudio = (f: ClientUploadFile) => (f.contentType ?? '').startsWith('audio/');
const isPdf = (f: ClientUploadFile) => f.contentType === 'application/pdf' || /\.pdf$/i.test(f.fileName);

const saveFile = (f: ClientUploadFile) => void downloadFile(mediaUrl(f.url) ?? f.url, f.fileName);

/** Popup preview for "Open" — shows the file in place instead of downloading it. */
function PreviewDialog({ file, onClose }: { file: ClientUploadFile | null; onClose: () => void }) {
  const url = file ? mediaUrl(file.url) ?? file.url : '';
  return (
    <Dialog open={!!file} onOpenChange={(v) => !v && onClose()}>
      <DialogContent size="xl">
        {file && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, paddingRight: 28, flexWrap: 'wrap' }}>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <DialogTitle style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={file.fileName}>
                  {file.fileName}
                </DialogTitle>
                <DialogDescription>
                  {fmtSize(file.size)} · {file.uploadedByName} · {fmtWhen(file.createdAt)}
                </DialogDescription>
              </div>
              <button type="button" className="btn bg sm" onClick={() => saveFile(file)} title="Download">
                <Download className="h-3.5 w-3.5" /> Download
              </button>
            </div>
            <div
              style={{
                height: 'min(65vh, 600px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                borderRadius: 12,
                background: 'var(--line, #eef0f3)',
              }}
            >
              {isImage(file) ? (
                <SmartImage
                  src={url}
                  fileName={file.fileName}
                  contentType={file.contentType}
                  alt={file.fileName}
                  style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                />
              ) : isVideo(file) ? (
                <video src={url} controls preload="metadata" style={{ maxWidth: '100%', maxHeight: '100%' }} />
              ) : isAudio(file) ? (
                <audio src={url} controls style={{ width: '90%' }} />
              ) : isPdf(file) ? (
                <iframe src={url} title={file.fileName} style={{ width: '100%', height: '100%', border: 0, background: '#fff' }} />
              ) : (
                <div style={{ display: 'grid', justifyItems: 'center', gap: 8, padding: 24, textAlign: 'center' }}>
                  <FileText className="h-10 w-10" />
                  <span style={{ fontWeight: 600 }}>{file.fileName}</span>
                  <span className="muted" style={{ fontSize: 13 }}>No preview for this file type — download it to open.</span>
                </div>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function FileIcon({ file }: { file: ClientUploadFile }) {
  if (isImage(file)) {
    return (
      <SmartImage
        src={mediaUrl(file.url) ?? file.url}
        fileName={file.fileName}
        contentType={file.contentType}
        alt=""
        loading="lazy"
        style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8, flex: 'none', background: 'var(--line, #e5e7eb)' }}
      />
    );
  }
  const Icon = isVideo(file) ? Film : FileText;
  return (
    <span
      style={{ width: 44, height: 44, borderRadius: 8, flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--line, #eef0f3)' }}
    >
      <Icon className="h-5 w-5" />
    </span>
  );
}

export function ClientUploadsPage({ portal }: { portal: Portal }) {
  const isAdmin = useAuth((s) => s.user?.role) === 'SUPER_ADMIN';
  // Team portal is download-only: only admins upload (and delete).
  const canUpload = portal === 'admin';
  const qc = useQueryClient();
  const [customerId, setCustomerId] = useState('');
  const [search, setSearch] = useState('');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [preview, setPreview] = useState<ClientUploadFile | null>(null);
  const [dragging, setDragging] = useState(false);
  const [toDelete, setToDelete] = useState<ClientUploadFile | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Ticked files, remembered per client so switching clients starts clean.
  const [picked, setPicked] = useState<{ customerId: string; ids: string[] }>({ customerId: '', ids: [] });
  const [zipping, setZipping] = useState<'all' | 'selected' | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const customersQ = useQuery({ queryKey: ['client-uploads', 'customers'], queryFn: clientUploadsApi.customers });
  const filesQ = useQuery({
    queryKey: ['client-uploads', 'files', customerId],
    queryFn: () => clientUploadsApi.files(customerId),
    enabled: !!customerId,
  });

  const customers = useMemo(() => customersQ.data ?? [], [customersQ.data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => c.name.toLowerCase().includes(q) || c.clientId.toLowerCase().includes(q));
  }, [customers, search]);
  const selected = customers.find((c) => c.id === customerId);
  const uploading = queue.some((q) => q.percent < 100 && !q.error);

  const patch = (key: string, p: Partial<QueueItem>) => setQueue((qs) => qs.map((q) => (q.key === key ? { ...q, ...p } : q)));

  async function startUpload(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (!canUpload || !customerId || files.length === 0) return;
    const target = customerId;
    const items = files.map((f, i) => ({ key: `${Date.now()}-${i}-${f.name}`, name: f.name, size: f.size, percent: 0 }));
    setQueue((qs) => [...items, ...qs.filter((q) => q.percent < 100 || q.error)]);
    let done = 0;
    // One at a time: each file already uploads in parallel blocks.
    for (let i = 0; i < files.length; i++) {
      const it = items[i];
      try {
        await clientUploadsApi.upload(target, files[i], (percent) => patch(it.key, { percent }));
        patch(it.key, { percent: 100 });
        done++;
        void qc.invalidateQueries({ queryKey: ['client-uploads', 'files', target] });
      } catch (e) {
        patch(it.key, { error: errMsg(e, 'Upload failed') });
      }
    }
    void qc.invalidateQueries({ queryKey: ['client-uploads', 'customers'] });
    if (done) toast.success(done === 1 ? 'File uploaded' : `${done} files uploaded`);
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await clientUploadsApi.remove(customerId, toDelete.id);
      toast.success('File deleted');
      setToDelete(null);
      void qc.invalidateQueries({ queryKey: ['client-uploads'] });
    } catch (e) {
      toast.error(errMsg(e, 'Could not delete the file'));
    } finally {
      setDeleting(false);
    }
  }

  const files = filesQ.data ?? [];
  const pickedIds = new Set(picked.customerId === customerId ? picked.ids.filter((id) => files.some((f) => f.id === id)) : []);
  const allPicked = files.length > 0 && pickedIds.size === files.length;
  const setPickedIds = (ids: string[]) => setPicked({ customerId, ids });
  const togglePick = (id: string) =>
    setPickedIds(pickedIds.has(id) ? [...pickedIds].filter((x) => x !== id) : [...pickedIds, id]);

  async function downloadZip(which: 'all' | 'selected') {
    if (!customerId || zipping) return;
    setZipping(which);
    try {
      const n = await clientUploadsApi.downloadZip(customerId, which === 'selected' ? [...pickedIds] : undefined);
      toast.success(`Preparing a ZIP of ${n} file${n === 1 ? '' : 's'} — it will start downloading shortly`);
    } catch (e) {
      toast.error(errMsg(e, 'Could not download the ZIP'));
    } finally {
      setZipping(null);
    }
  }

  return (
    <div className="ec-page">
      <PageHeader
        eyebrow={portal === 'admin' ? 'EG ELOMA · ADMIN' : 'EG ELOMA · TEAM'}
        title={canUpload ? 'Upload' : 'Download'}
        description={
          canUpload
            ? 'Choose a client, then upload images, documents, videos or any other file — no size limit. These files are visible only to admins and the team, never to the client.'
            : 'Choose a client to open or download the files the admin has uploaded for them.'
        }
      />

      <section className="glass up" style={{ padding: 20, display: 'grid', gap: 12 }}>
        <label className="eyebrow" htmlFor="upload-client">
          Client
        </label>
        {customersQ.isLoading ? (
          <LoadingBlock label="Loading clients…" />
        ) : customersQ.isError ? (
          <ErrorState onRetry={() => customersQ.refetch()} />
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            <div style={{ position: 'relative', flex: '1 1 220px' }}>
              <Search className="h-4 w-4" style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', opacity: 0.55 }} />
              <input
                className="inp"
                style={{ paddingLeft: 32, width: '100%' }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name or client ID"
                aria-label="Search clients"
              />
            </div>
            <select
              id="upload-client"
              className="inp"
              style={{ flex: '2 1 280px' }}
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value);
                setQueue((qs) => qs.filter((q) => q.percent < 100 && !q.error));
              }}
              disabled={uploading}
            >
              <option value="">Choose a client…</option>
              {selected && !filtered.some((c) => c.id === selected.id) && (
                <option value={selected.id}>
                  {selected.name} ({selected.clientId})
                </option>
              )}
              {filtered.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.clientId}){c.files ? ` · ${c.files} file${c.files === 1 ? '' : 's'}` : ''}
                  {c.status !== 'ACTIVE' ? ` · ${c.status.toLowerCase()}` : ''}
                </option>
              ))}
            </select>
          </div>
        )}
      </section>

      {customerId && (
        <>
          {canUpload && (
            <section
              className="glass up"
              style={{
                padding: 28,
                textAlign: 'center',
                border: `2px dashed ${dragging ? 'var(--accent, #2563eb)' : 'var(--line, #d0d5dd)'}`,
                cursor: 'pointer',
              }}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void startUpload(e.dataTransfer.files);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
              aria-label={`Upload files for ${selected?.name ?? 'this client'}`}
            >
              <UploadCloud className="mx-auto h-8 w-8" style={{ opacity: 0.7 }} />
              <p style={{ margin: '10px 0 4px', fontWeight: 600 }}>
                Drop files here or <span className="linkbtn">browse</span>
              </p>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Uploading to <b>{selected?.name}</b> ({selected?.clientId}) · any file type, any size
              </p>
              <input
                ref={inputRef}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  void startUpload(e.target.files);
                  e.target.value = '';
                }}
              />
            </section>
          )}

          {canUpload && queue.length > 0 && (
            <section className="glass up" style={{ padding: 16, display: 'grid', gap: 10 }}>
              {queue.map((q) => (
                <div key={q.key} style={{ display: 'grid', gap: 4 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.name}</span>
                    <span className="muted">{fmtSize(q.size)}</span>
                    <span className={q.error ? 'chip c-red' : q.percent >= 100 ? 'chip c-ok' : 'muted'}>
                      {q.error ? 'Failed' : q.percent >= 100 ? 'Done' : `${q.percent}%`}
                    </span>
                    {(q.error || q.percent >= 100) && (
                      <button
                        type="button"
                        className="btn bg sm"
                        aria-label="Dismiss"
                        onClick={() => setQueue((qs) => qs.filter((x) => x.key !== q.key))}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {!q.error && q.percent < 100 && (
                    <div style={{ height: 6, borderRadius: 4, background: 'var(--line, #e5e7eb)', overflow: 'hidden' }}>
                      <div style={{ width: `${q.percent}%`, height: '100%', background: 'var(--accent, #2563eb)', transition: 'width .2s' }} />
                    </div>
                  )}
                  {q.error && (
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--red, #dc2626)' }}>{q.error}</p>
                  )}
                </div>
              ))}
            </section>
          )}

          <section className="glass up" style={{ padding: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
              {files.length > 0 && (
                <input
                  type="checkbox"
                  className="h-4 w-4"
                  checked={allPicked}
                  ref={(el) => {
                    if (el) el.indeterminate = pickedIds.size > 0 && !allPicked;
                  }}
                  onChange={() => setPickedIds(allPicked ? [] : files.map((f) => f.id))}
                  aria-label="Select all files"
                  title="Select all"
                />
              )}
              <span className="eyebrow">Files</span>
              {files.length > 0 && (
                <span className="muted" style={{ fontSize: 12 }}>
                  {pickedIds.size > 0 ? `${pickedIds.size} of ${files.length} selected` : files.length}
                </span>
              )}
              {files.length > 0 && (
                <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {pickedIds.size > 0 && (
                    <>
                      <button type="button" className="btn bg sm" onClick={() => setPickedIds([])}>
                        <X className="h-3.5 w-3.5" /> Clear
                      </button>
                      <button type="button" className="btn bg sm" disabled={!!zipping} onClick={() => void downloadZip('selected')}>
                        {zipping === 'selected' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                        Download selected ({pickedIds.size})
                      </button>
                    </>
                  )}
                  <button type="button" className="btn bg sm" disabled={!!zipping} onClick={() => void downloadZip('all')}>
                    {zipping === 'all' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileArchive className="h-3.5 w-3.5" />}
                    Download all (ZIP)
                  </button>
                </div>
              )}
            </div>
            {filesQ.isLoading ? (
              <LoadingBlock label="Loading files…" />
            ) : filesQ.isError ? (
              <ErrorState onRetry={() => filesQ.refetch()} />
            ) : files.length === 0 ? (
              <EmptyState icon={<ImageIcon />} title="No files yet" description={canUpload ? 'Files you upload for this client will show here.' : 'No files have been uploaded for this client yet.'} />
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {files.map((f) => (
                  <div
                    key={f.id}
                    style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 4px', borderTop: '1px solid var(--line, #eef0f3)', flexWrap: 'wrap' }}
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={pickedIds.has(f.id)}
                      onChange={() => togglePick(f.id)}
                      aria-label={`Select ${f.fileName}`}
                    />
                    <FileIcon file={f} />
                    <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.fileName}>
                        {f.fileName}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {fmtSize(f.size)} · {f.uploadedByName} · {fmtWhen(f.createdAt)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn bg sm" onClick={() => setPreview(f)} title="Open">
                        <Eye className="h-3.5 w-3.5" /> Open
                      </button>
                      <button type="button" className="btn bg sm" onClick={() => saveFile(f)} title="Download">
                        <Download className="h-3.5 w-3.5" /> Download
                      </button>
                      {isAdmin && (
                        <button type="button" className="btn bg sm" onClick={() => setToDelete(f)} title="Delete" aria-label={`Delete ${f.fileName}`}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <PreviewDialog file={preview} onClose={() => setPreview(null)} />

      <ConfirmDialog
        open={!!toDelete}
        onOpenChange={(v) => !v && setToDelete(null)}
        title="Delete this file?"
        description={toDelete ? `"${toDelete.fileName}" will be permanently removed for ${selected?.name ?? 'this client'}. This cannot be undone.` : undefined}
        confirmLabel="Delete"
        destructive
        loading={deleting}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

export const AdminUploadsPage = () => <ClientUploadsPage portal="admin" />;
export const TeamUploadsPage = () => <ClientUploadsPage portal="team" />;
