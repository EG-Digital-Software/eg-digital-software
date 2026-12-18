import React, { useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { ApiError, errorMessage } from '../api/client';
import { fileUrl, imageUrl } from '../api/tasks';
import type { AccessPointData, Task, TaskApproval, TaskAttachment } from '../api/types';
import { useAuth } from '../context/AuthContext';
import { useScope } from '../context/ScopeContext';
import { useFileViewer } from '../lib/fileViewer';
import { formatStamp, isImage } from '../lib/format';
import { useRefetchTask, useSetTask } from '../lib/queries';
import { Btn, Card, EmptyCard, Muted, Pill, T, type PillKind } from '../ui';
import { colors } from '../theme';
import { Input, SmallBtn, confirmDestroy } from '../admin/tasks/common';

/*
 * Client portal task tabs, mirroring the web's TaskDialog for a CLIENT login:
 *  - Approvals: the customer reviews requests and approves/rejects them (with
 *    optional feedback). Raising, resubmitting, re-opening and deleting stay
 *    with the team/admin.
 *  - Access Point: locked behind the user's own 6-digit PIN; anyone can add
 *    entries, but only their own can be edited or deleted.
 * An admin viewing the portal without edit rights sees both read-only.
 */

const APPROVAL_PILL: Record<string, { kind: PillKind; label: string }> = {
  PENDING: { kind: 'warn', label: 'Pending' },
  APPROVED: { kind: 'ok', label: 'Approved' },
  REJECTED: { kind: 'red', label: 'Rejected' },
};

function ApprovalFiles({ files }: { files: TaskAttachment[] }) {
  const view = useFileViewer();
  const open = (i: number) => view(files.map((x) => ({ url: fileUrl(x.url), name: x.fileName, contentType: x.contentType })), i);
  if (!files.length) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
      {files.map((f, i) =>
        isImage(f.contentType, f.fileName) ? (
          <Pressable key={f.id} onPress={() => open(i)} accessibilityLabel={`Open ${f.fileName}`}>
            <Image source={{ uri: imageUrl(f.url) }} style={{ width: 64, height: 64, borderRadius: 8, backgroundColor: colors.soft }} />
          </Pressable>
        ) : (
          <Pressable
            key={f.id}
            onPress={() => open(i)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 34, borderRadius: 8, borderWidth: 1, borderColor: colors.line, maxWidth: '100%' }}
          >
            <Ionicons name="document-outline" size={15} color={colors.green} />
            <T size={12.5} numberOfLines={1} style={{ flexShrink: 1 }}>
              {f.fileName}
            </T>
          </Pressable>
        )
      )}
    </View>
  );
}

export function ClientApprovals({ task }: { task: Task }) {
  const { admin } = useAuth();
  const { api } = useScope();
  const setTask = useSetTask();
  const refetch = useRefetchTask(task.id);
  const readOnly = !!admin && !admin.edit;
  const [feedback, setFeedback] = useState<Record<string, string>>({});

  const decide = useMutation({
    mutationFn: (v: { id: string; status: 'APPROVED' | 'REJECTED'; feedback: string | null }) =>
      api!.decideApproval(task.id, v.id, { status: v.status, feedback: v.feedback }),
    onSuccess: (updated) => {
      setTask({ ...task, approvals: task.approvals.map((a) => (a.id === updated.id ? { ...a, ...updated } : a)) });
      refetch();
    },
    onError: (e) => Alert.alert('Not saved', errorMessage(e)),
  });

  const ask = (a: TaskApproval, status: 'APPROVED' | 'REJECTED') => {
    // Feedback saved earlier (before an admin re-open) stays as it was.
    const fb = a.feedback ?? (feedback[a.id]?.trim() || null);
    Alert.alert(status === 'APPROVED' ? 'Approve this request?' : 'Reject this request?', a.subject || undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: status === 'APPROVED' ? 'Approve' : 'Reject',
        style: status === 'REJECTED' ? 'destructive' : 'default',
        onPress: () => decide.mutate({ id: a.id, status, feedback: fb }),
      },
    ]);
  };

  const approvals = task.approvals ?? [];
  const roots = approvals.filter((a) => !a.parentId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rootNo = new Map([...roots].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((a, i) => [a.id, i + 1]));
  const kids = (id: string) => approvals.filter((a) => a.parentId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const entry = (a: TaskApproval, label: string) => {
    const pill = APPROVAL_PILL[a.status] ?? APPROVAL_PILL.PENDING!;
    const busy = decide.isPending && decide.variables?.id === a.id;
    return (
      <View key={a.id} style={{ paddingTop: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <T w="s" size={12.5} color={colors.green} style={{ flex: 1 }}>
            {label}
          </T>
          <Pill kind={pill.kind} label={pill.label} />
        </View>
        {a.subject ? (
          <T w="s" size={15} style={{ marginTop: 4 }}>
            {a.subject}
          </T>
        ) : null}
        {a.message ? (
          <T size={14} selectable style={{ marginTop: 4, lineHeight: 20 }}>
            {a.message}
          </T>
        ) : null}
        <Muted size={12} style={{ marginTop: 4 }}>
          {formatStamp(a.createdAt)} · by {a.requestedByName}
        </Muted>
        <ApprovalFiles files={a.attachments ?? []} />
        {a.status !== 'PENDING' ? (
          <View style={{ marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: colors.soft2 }}>
            <Muted size={12}>
              {a.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {a.decidedByName ?? '—'}
              {a.decidedAt ? ` · ${formatStamp(a.decidedAt)}` : ''}
            </Muted>
            {a.feedback ? (
              <T size={13.5} selectable style={{ marginTop: 4 }}>
                {a.feedback}
              </T>
            ) : null}
          </View>
        ) : readOnly ? (
          <Muted size={12.5} style={{ marginTop: 8 }}>
            Waiting for the customer's decision.
          </Muted>
        ) : (
          <>
            {a.feedback ? (
              <Muted size={13} style={{ marginTop: 8 }}>
                Feedback: {a.feedback}
              </Muted>
            ) : (
              <Input
                value={feedback[a.id] ?? ''}
                onChangeText={(v) => setFeedback((f) => ({ ...f, [a.id]: v }))}
                placeholder="Feedback (optional)"
                multiline
                maxLength={5000}
                style={{ marginTop: 10, minHeight: 60 }}
              />
            )}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              <SmallBtn title={busy && decide.variables?.status === 'APPROVED' ? 'Saving…' : 'Approve'} icon="checkmark" tone="good" disabled={decide.isPending} onPress={() => ask(a, 'APPROVED')} />
              <SmallBtn title={busy && decide.variables?.status === 'REJECTED' ? 'Saving…' : 'Reject'} icon="close" tone="danger" disabled={decide.isPending} onPress={() => ask(a, 'REJECTED')} />
            </View>
          </>
        )}
      </View>
    );
  };

  if (roots.length === 0) {
    return <EmptyCard icon="shield-checkmark-outline" title="No approval requests yet" body="When your team sends something for your approval, it shows up here." style={{ marginTop: 16 }} />;
  }
  return (
    <>
      {roots.map((r) => {
        const children = kids(r.id);
        const no = rootNo.get(r.id);
        return (
          <Card key={r.id} style={{ paddingHorizontal: 14, paddingBottom: 14, marginTop: 14 }}>
            {entry(r, `Approval #${no}`)}
            {children.map((c, i) => (
              <View key={c.id} style={{ marginTop: 12, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: colors.greenIndicator }}>
                {entry(c, `Resubmission #${no}.${i + 1}`)}
              </View>
            ))}
          </Card>
        );
      })}
    </>
  );
}

const ACCESS_ACTION: Record<string, string> = {
  UNLOCKED: 'Opened',
  ADDED: 'Added',
  EDITED: 'Edited',
  DELETED: 'Deleted',
  PIN_FAILED: 'Wrong PIN',
};

/** Access Point — mount it only while its tab is open: unmounting locks it again. */
export function ClientAccessPoint({ task }: { task: Task }) {
  const { user, admin } = useAuth();
  const { api } = useScope();
  const readOnly = !!admin && !admin.edit;
  const [pin, setPin] = useState('');
  const [key, setKey] = useState<string | null>(null);
  const [data, setData] = useState<AccessPointData | null>(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [showLog, setShowLog] = useState(false);

  const lock = () => {
    setKey(null);
    setData(null);
    setEditing(null);
  };

  const unlock = useMutation({
    mutationFn: () => api!.unlockAccessPoint(task.id, pin.trim()),
    onSuccess: (r) => {
      setKey(r.key);
      setData({ entries: r.entries, log: r.log });
      setPin('');
    },
    onError: (e) => Alert.alert(e instanceof ApiError && e.status === 429 ? 'Locked for now' : 'Could not open', errorMessage(e)),
  });
  // Run a change with the key, then reload the entries and the record.
  const change = useMutation({
    mutationFn: async (fn: (k: string) => Promise<unknown>) => {
      await fn(key!);
      return api!.getAccessPoint(task.id, key!);
    },
    onSuccess: (d) => setData(d),
    onError: (e) => {
      // The unlock key ran out (or was refused): back to the PIN screen.
      if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 423)) lock();
      Alert.alert('Not saved', errorMessage(e));
    },
  });

  if (!key || !data) {
    return (
      <Card style={{ padding: 16, marginTop: 16, alignItems: 'center' }}>
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
          <Ionicons name="key-outline" size={24} color={colors.green} />
        </View>
        <T w="s" size={16}>
          Access Point is locked
        </T>
        <Muted size={13} style={{ textAlign: 'center', marginTop: 4 }}>
          Enter your 6-digit PIN. Your name and everything you do here will be recorded. It locks again when you leave this tab.
        </Muted>
        <Input
          value={pin}
          onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 6))}
          placeholder="••••••"
          secureTextEntry
          keyboardType="number-pad"
          maxLength={6}
          accessibilityLabel="Access PIN"
          onSubmitEditing={() => pin.length === 6 && !unlock.isPending && unlock.mutate()}
          style={{ alignSelf: 'stretch', marginTop: 14, textAlign: 'center', letterSpacing: 6 }}
        />
        <Btn title="Unlock" icon="lock-open-outline" loading={unlock.isPending} disabled={pin.length !== 6} onPress={() => unlock.mutate()} style={{ alignSelf: 'stretch', marginTop: 12 }} />
        <Muted size={12} style={{ textAlign: 'center', marginTop: 10 }}>
          {admin ? 'This portal opens with the customer’s own PIN.' : 'Find your PIN in Profile → Access PIN.'}
        </Muted>
      </Card>
    );
  }

  const entries = [...data.entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
        <Ionicons name="lock-open-outline" size={16} color={colors.okFg} />
        <T w="s" size={13} color={colors.okFg} style={{ flex: 1 }}>
          Unlocked: locks again when you leave this tab
        </T>
        <SmallBtn title="Lock" icon="lock-closed-outline" onPress={lock} />
      </View>
      {!readOnly ? (
        <Card style={{ padding: 14, marginTop: 10 }}>
          <Input value={draft} onChangeText={setDraft} placeholder="Add access details (URL, username, password…)" multiline maxLength={5000} />
          <Btn
            title="Add entry"
            icon="add"
            style={{ marginTop: 10 }}
            loading={change.isPending && !editing}
            disabled={!draft.trim() || change.isPending}
            onPress={() => change.mutate((k) => api!.addAccessEntry(task.id, k, draft.trim()), { onSuccess: () => setDraft('') })}
          />
        </Card>
      ) : null}
      {entries.length === 0 ? (
        <Muted size={13} style={{ marginTop: 12, textAlign: 'center' }}>
          No access points yet.
        </Muted>
      ) : (
        entries.map((n) => {
          // Clients manage only their own entries (the API checks it too).
          const mine = !!user?.id && n.authorId === user.id && !readOnly;
          return (
            <Card key={n.id} style={{ padding: 14, marginTop: 10 }}>
              {editing?.id === n.id ? (
                <>
                  <Input value={editing.body} onChangeText={(v) => setEditing({ id: n.id, body: v })} multiline autoFocus maxLength={5000} />
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                    <SmallBtn
                      title="Save"
                      tone="primary"
                      disabled={!editing.body.trim() || change.isPending}
                      onPress={() => change.mutate((k) => api!.editAccessEntry(task.id, k, n.id, editing.body.trim()), { onSuccess: () => setEditing(null) })}
                    />
                    <SmallBtn title="Cancel" onPress={() => setEditing(null)} />
                  </View>
                </>
              ) : (
                <>
                  <T size={14} selectable style={{ lineHeight: 20 }}>
                    {n.body}
                  </T>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
                    <Muted size={12} style={{ flex: 1 }}>
                      {n.authorId === user?.id ? 'You' : n.authorName} · {formatStamp(n.createdAt)}
                    </Muted>
                    {mine ? (
                      <>
                        <Pressable onPress={() => setEditing({ id: n.id, body: n.body })} hitSlop={8} accessibilityLabel="Edit entry">
                          <Ionicons name="create-outline" size={18} color={colors.muted} />
                        </Pressable>
                        <Pressable
                          onPress={() => confirmDestroy('Delete entry?', 'Remove these access details?', () => change.mutate((k) => api!.deleteAccessEntry(task.id, k, n.id)))}
                          hitSlop={8}
                          accessibilityLabel="Delete entry"
                        >
                          <Ionicons name="trash-outline" size={18} color={colors.redFg} />
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                </>
              )}
            </Card>
          );
        })
      )}
      <Pressable onPress={() => setShowLog((s) => !s)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 16 }}>
        <Ionicons name={showLog ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.muted} />
        <T w="s" size={14}>
          Activity record ({data.log.length})
        </T>
      </Pressable>
      {showLog ? (
        <Card style={{ marginTop: 8 }}>
          {data.log.map((l, i) => (
            <View key={l.id} style={{ paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
              <T size={13.5}>
                <T w="s" size={13.5} color={l.action === 'PIN_FAILED' ? colors.redFg : colors.fg}>
                  {ACCESS_ACTION[l.action] ?? l.action}
                </T>{' '}
                · {l.userName}
              </T>
              <Muted size={12}>
                {formatStamp(l.createdAt)}
                {l.detail ? ` · ${l.detail}` : ''}
              </Muted>
            </View>
          ))}
        </Card>
      ) : null}
    </>
  );
}
