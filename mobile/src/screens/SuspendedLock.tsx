import React from 'react';
import { View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSuspension } from '../lib/portal';
import { Btn, Card, Muted, Screen, T } from '../ui';
import { colors } from '../theme';

/** Red notice for a suspended account: the admin's reason plus who to contact. */
export function SuspendedNotice({ reason, note }: { reason: string | null; note?: string }) {
  return (
    <Card style={{ padding: 16, backgroundColor: colors.redBg, borderColor: colors.red, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="alert-circle" size={20} color={colors.red} />
        <T w="s" size={15}>
          Your account is suspended
        </T>
      </View>
      {reason ? (
        <T size={14} style={{ lineHeight: 20 }}>
          <T w="b" size={14}>
            Reason:{' '}
          </T>
          {reason}
        </T>
      ) : null}
      <Muted size={13}>{note ?? 'Please contact EG Admin to restore access.'}</Muted>
    </Card>
  );
}

/**
 * Wraps a client screen that is locked while the account is suspended — only
 * Overview, Profile and Notifications stay open (same as the web portal).
 * `openForPayment`: the screen stays open when the suspension is for an overdue
 * payment (Invoices, so the client can pay).
 */
export function lockWhenSuspended<P extends object>(
  Component: React.ComponentType<P>,
  title: string,
  { openForPayment = false }: { openForPayment?: boolean } = {}
) {
  function Locked(props: P) {
    const { suspended, forPayment, reason } = useSuspension();
    const nav = useNavigation<any>();
    if (!suspended || (openForPayment && forPayment)) return <Component {...props} />;
    return (
      <Screen title={title} back={nav.canGoBack()}>
        <View style={{ alignItems: 'center', gap: 8, marginTop: 24, marginBottom: 16 }}>
          <Ionicons name="lock-closed-outline" size={30} color={colors.muted} />
          <T w="s" size={18}>
            This section is locked
          </T>
          <Muted size={14} style={{ textAlign: 'center' }}>
            {forPayment
              ? 'Only the Overview and Invoices are available while your account is suspended.'
              : 'Only the Overview is available while your account is suspended.'}
          </Muted>
        </View>
        <SuspendedNotice reason={reason} />
        <Btn title="Go to Overview" style={{ marginTop: 16 }} onPress={() => nav.navigate('Main', { screen: 'Overview' })} />
      </Screen>
    );
  }
  Locked.displayName = `Locked(${Component.displayName || Component.name || 'Screen'})`;
  return Locked;
}
