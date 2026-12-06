import React, { useMemo, useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, Btn, Card, EmptyCard, ErrorBox, Eyebrow, Loading, Muted, Pill, Screen, SearchField, T } from '../../ui';
import { colors } from '../../theme';
import { errorMessage } from '../../api/client';
import { fileUrl, imageUrl, type PickedFile } from '../../api/tasks';
import { uploadKeys, uploadsApi, type ClientUploadFile } from '../../api/admin/uploads';
import { pickFiles } from '../tasks/common';
import { fileKind, useFileViewer } from '../../lib/fileViewer';
import { formatSize, formatStamp } from '../../lib/format';
import type { AdminRoute } from '../types';

/**
 * Upload (web Admin "Upload" tab): pick a client, then upload photos, videos,
 * documents — anything, any size. Staff-only: clients never see these files.
 *   Uploads       —                              client picker
 *   UploadFiles   { customerId, name, clientId }  upload + that client's files
 */

function UploadsScreen() {
  const nav = useNavigation<any>();
  const [search, setSearch] = useState('');
  const q = useQuery({ queryKey: uploadKeys.customers, queryFn: uploadsApi.customers });
  const list = useMemo(() => {
    const t = search.trim().toLowerCase();
    const all = q.data ?? [];
    return t ? all.filter((c) => c.name.toLowerCase().includes(t) || c.clientId.toLowerCase().includes(t)) : all;
  }, [q.data, search]);

  return (
    <Screen title="Upload" back refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Muted size={13} style={{ marginBottom: 12, lineHeight: 19 }}>
        Choose a client, then upload photos, videos, documents or any other file — no size limit. Only admins and the team see
        these files, never the client.
      </Muted>
      <SearchField value={search} onChangeText={setSearch} placeholder="Search by name or client ID" style={{ marginBottom: 14 }} />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBox message={errorMessage(q.error, 'Could not load clients')} onRetry={() => void q.refetch()} />
      ) : list.length === 0 ? (
        <EmptyCard icon="business-outline" title={search ? 'No matching clients' : 'No clients yet'} />
      ) : (
        <Card>
          {list.map((c, i) => (
            <Pressable
              key={c.id}
              onPress={() => nav.navigate('UploadFiles', { customerId: c.id, name: c.name, clientId: c.clientId })}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}
            >
              <View style={{ flex: 1 }}>
                <T w="s" size={14.5} numberOfLines={1}>
                  {c.name}
                </T>
                <Muted size={12.5}>
                  {c.clientId}
                  {c.status !== 'ACTIVE' ? ` · ${c.status.toLowerCase()}` : ''}
                </Muted>
              </View>
              {c.files ? <Pill kind="info" label={`${c.files} file${c.files === 1 ? '' : 's'}`} /> : null}
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </Card>
      )}
    </Screen>
  );
}

type QueueItem = { key: string; name: string; size: number; percent: number; error?: string };

function Thumb({ file }: { file: ClientUploadFile }) {
  const kind = fileKind({ url: file.url, name: file.fileName, contentType: file.contentType });
  if (kind === 'image') {
    return <Image source={{ uri: imageUrl(file.url) }} style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: colors.line }} />;
  }
  const icon = kind === 'video' ? 'film-outline' : kind === 'pdf' ? 'document-text-outline' : kind === 'audio' ? 'musical-notes-outline' : 'document-outline';
  return (
    <View style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: colors.greenTint, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={22} color={colors.green} />
    </View>
  );
}

function UploadFilesScreen() {
  const { customerId, name, clientId } = useRoute<any>().params as { customerId: string; name: string; clientId: string };
  const qc = useQueryClient();
  const openViewer = useFileViewer();
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const q = useQuery({ queryKey: uploadKeys.files(customerId), queryFn: () => uploadsApi.files(customerId) });
  const files = q.data ?? [];
  const busy = queue.some((x) => x.percent < 100 && !x.error);

  const patch = (key: string, p: Partial<QueueItem>) => setQueue((qs) => qs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const start = async (picked: PickedFile[]) => {
    const items = picked.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, size: f.size ?? 0, percent: 0 }));
    setQueue((qs) => [...items, ...qs.filter((x) => x.percent < 100 || x.error)]);
    let done = 0;
    // One at a time: each big file already uploads in parallel blocks.
    for (let i = 0; i < picked.length; i++) {
      const it = items[i]!;
      try {
        await uploadsApi.upload(customerId, picked[i]!, (percent) => patch(it.key, { percent }));
        patch(it.key, { percent: 100 });
        done++;
        void qc.invalidateQueries({ queryKey: uploadKeys.files(customerId) });
      } catch (e) {
        patch(it.key, { error: errorMessage(e, 'Upload failed') });
      }
    }
    void qc.invalidateQueries({ queryKey: uploadKeys.customers });
    if (done) Alert.alert(done === 1 ? 'File uploaded' : `${done} files uploaded`);
  };

  const remove = (f: ClientUploadFile) =>
    Alert.alert('Delete this file?', `"${f.fileName}" will be permanently removed for ${name}. This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await uploadsApi.remove(customerId, f.id);
            void qc.invalidateQueries({ queryKey: ['admin', 'client-uploads'] });
          } catch (e) {
            Alert.alert('Could not delete the file', errorMessage(e));
          }
        },
      },
    ]);

  const viewerFiles = files.map((f) => ({ url: fileUrl(f.url), name: f.fileName, contentType: f.contentType }));

  return (
    <Screen title="Upload" back refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      <Card style={{ padding: 16, marginBottom: 14 }}>
        <Eyebrow>Client</Eyebrow>
        <T w="b" size={16} style={{ marginTop: 6 }}>
          {name}
        </T>
        <Muted size={12.5}>{clientId}</Muted>
        <Btn
          title={busy ? 'Uploading…' : 'Upload files'}
          icon="cloud-upload-outline"
          variant="dashed"
          disabled={busy}
          onPress={() => pickFiles((p) => void start(p), { multiple: true })}
          style={{ marginTop: 14 }}
        />
        <Muted size={12} style={{ marginTop: 8, textAlign: 'center' }}>
          Photos, videos, documents — any file type, any size
        </Muted>
      </Card>

      {queue.length ? (
        <Card style={{ padding: 14, marginBottom: 14, gap: 12 }}>
          {queue.map((x) => (
            <View key={x.key} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <T size={13.5} numberOfLines={1} style={{ flex: 1 }}>
                  {x.name}
                </T>
                {x.size ? <Muted size={12}>{formatSize(x.size)}</Muted> : null}
                {x.error ? (
                  <Pill kind="red" label="Failed" />
                ) : x.percent >= 100 ? (
                  <Pill kind="ok" label="Done" />
                ) : (
                  <Muted size={12}>{x.percent}%</Muted>
                )}
                {x.error || x.percent >= 100 ? (
                  <Pressable hitSlop={10} onPress={() => setQueue((qs) => qs.filter((y) => y.key !== x.key))}>
                    <Ionicons name="close" size={18} color={colors.muted} />
                  </Pressable>
                ) : null}
              </View>
              {!x.error && x.percent < 100 ? <Bar pct={x.percent} /> : null}
              {x.error ? (
                <T size={12} color={colors.red}>
                  {x.error}
                </T>
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}

      <Eyebrow style={{ marginBottom: 10, marginLeft: 2 }}>Files{files.length ? ` · ${files.length}` : ''}</Eyebrow>
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBox message={errorMessage(q.error, 'Could not load files')} onRetry={() => void q.refetch()} />
      ) : files.length === 0 ? (
        <EmptyCard icon="images-outline" title="No files yet" body="Files you upload for this client will show here." />
      ) : (
        <Card>
          {files.map((f, i) => (
            <Pressable
              key={f.id}
              onPress={() => openViewer(viewerFiles, i)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}
            >
              <Thumb file={f} />
              <View style={{ flex: 1 }}>
                <T w="s" size={14} numberOfLines={1}>
                  {f.fileName}
                </T>
                <Muted size={12} numberOfLines={1}>
                  {formatSize(f.size)} · {f.uploadedByName}
                </Muted>
                <Muted size={11.5}>{formatStamp(f.createdAt)}</Muted>
              </View>
              <Pressable hitSlop={10} onPress={() => remove(f)} accessibilityLabel={`Delete ${f.fileName}`}>
                <Ionicons name="trash-outline" size={20} color={colors.red} />
              </Pressable>
            </Pressable>
          ))}
        </Card>
      )}
      {files.length ? (
        <Muted size={12} style={{ textAlign: 'center', marginTop: 10 }}>
          Tap a file to open it — share or save it from the viewer.
        </Muted>
      ) : null}
    </Screen>
  );
}

export const routes: AdminRoute[] = [
  { name: 'Uploads', component: UploadsScreen },
  { name: 'UploadFiles', component: UploadFilesScreen },
];
