import { useEffect } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getSession } from '../api/client';

/**
 * The number on the app icon on the home screen (WhatsApp-style): unread
 * notifications + unread chats / tasks with new activity. Set whenever the count
 * changes and each time the app comes back to the foreground; cleared on sign-out.
 * (Android shows the number on launchers that support it — Samsung, Xiaomi,
 * OnePlus… — and a dot on the others.)
 */
function setBadge(count: number) {
  const n = Math.max(0, Math.floor(count));
  Notifications.setBadgeCountAsync(n).catch(() => undefined);
  // Many Android launchers count the notifications still in the tray: once
  // everything is read, clear them so the icon doesn't keep an old number.
  if (n === 0 && AppState.currentState === 'active') Notifications.dismissAllNotificationsAsync().catch(() => undefined);
}

export function useAppIconBadge(count: number) {
  useEffect(() => {
    // An admin looking at a customer's app must not get that customer's count.
    if (getSession()?.admin) return;
    setBadge(count);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !getSession()?.admin) setBadge(count);
    });
    return () => sub.remove();
  }, [count]);
}

export function clearAppIconBadge() {
  setBadge(0);
}
