import React, { useState } from 'react';
import { View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { TabBar, type TabMeta } from '../tabBar';
import { Sheet, T, useKeyboardVisible } from '../ui';
import { useAuth } from '../context/AuthContext';
import NotificationsScreen from '../screens/NotificationsScreen';
import CustomerPickerScreen from '../screens/CustomerPickerScreen';
import { AdminThreadScreen } from './shared';
import type { AdminRoute } from './types';
import * as dashboard from './dashboard';
import * as customers from './customers';
import * as tasks from './tasks';
import * as billing from './billing';
import * as team from './team';
import * as products from './products';
import * as vault from './vault';
import * as feedback from './feedback';
import * as company from './company';
import * as settings from './settings';
import * as uploads from './uploads';
import AdminMenu from './more/AdminMenu';
import AdminProfileScreen from './more/AdminProfileScreen';
import { useAdminTaskActivity } from './tasks/activity';
import { useAppIconBadge } from '../lib/appBadge';
import { useNotificationCount } from '../lib/portal';
import { colors } from '../theme';

const Tab = createBottomTabNavigator();

const TABS: TabMeta = {
  Dashboard: { label: 'Dashboard', icon: 'grid-outline', iconOn: 'grid' },
  Customers: { label: 'Customers', icon: 'business-outline', iconOn: 'business' },
  Tasks: { label: 'Tasks', icon: 'list-outline', iconOn: 'list' },
  Billing: { label: 'Billing', icon: 'receipt-outline', iconOn: 'receipt' },
};

/** Two tabs each side of the EG Eloma logo; the logo opens the full admin menu. */
function AdminNavBar(props: BottomTabBarProps) {
  const [menu, setMenu] = useState(false);
  // Tasks tab: how many tasks have activity this admin hasn't opened.
  const activity = useAdminTaskActivity();
  const badges: Record<string, [number, string]> = { Tasks: [activity.total, colors.red] };
  // Home-screen app icon: unread notifications + tasks with new activity.
  useAppIconBadge(useNotificationCount() + activity.total);
  const go = (name: string, params?: object) => {
    setMenu(false);
    props.navigation.navigate(name, params);
  };
  return (
    <>
      <DemoStrip />
      <TabBar {...props} tabs={TABS} badges={badges} center={{ onPress: () => setMenu(true), open: menu }} />
      <Sheet open={menu} onClose={() => setMenu(false)}>
        <AdminMenu go={go} onClose={() => setMenu(false)} />
      </Sheet>
    </>
  );
}

/**
 * Demo portal: an amber strip just above the tab bar on every tab, so sample
 * data is never mistaken for live (the web shows a banner the same way). The
 * centre stays clear for the logo button that rises over it.
 */
function DemoStrip() {
  const { inDemo, exitDemo } = useAuth();
  const keyboardUp = useKeyboardVisible();
  if (!inDemo || keyboardUp) return null;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', height: 34, paddingHorizontal: 14, backgroundColor: colors.warnBg, borderTopWidth: 1, borderTopColor: '#F5D9A8' }}
    >
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.amber }} />
        <T w="s" size={12} color={colors.warnFg} numberOfLines={1}>
          Demo · sample data
        </T>
      </View>
      <View style={{ width: 80 }} />
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        <Pressable onPress={exitDemo} hitSlop={8} accessibilityRole="button" accessibilityLabel="Exit demo" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <T w="b" size={12} color={colors.warnFg}>
            Exit demo
          </T>
          <Ionicons name="log-out-outline" size={14} color={colors.warnFg} />
        </Pressable>
      </View>
    </View>
  );
}

function AdminTabs() {
  return (
    <Tab.Navigator
      tabBar={(p) => <AdminNavBar {...p} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: '#fff' } }}
    >
      <Tab.Screen name="Dashboard" component={dashboard.Home} />
      <Tab.Screen name="Customers" component={customers.Home} />
      <Tab.Screen name="Tasks" component={tasks.Home} />
      <Tab.Screen name="Billing" component={billing.Home} />
    </Tab.Navigator>
  );
}

/** Root-stack screens of the admin app ("Main" is the tabs, as in the client app). */
export const adminRootScreens: AdminRoute[] = [
  { name: 'Main', component: AdminTabs },
  { name: 'AdminThread', component: AdminThreadScreen },
  { name: 'Notifications', component: NotificationsScreen },
  { name: 'Profile', component: AdminProfileScreen },
  { name: 'CustomerPicker', component: CustomerPickerScreen },
  ...dashboard.routes,
  ...customers.routes,
  ...tasks.routes,
  ...billing.routes,
  ...team.routes,
  ...products.routes,
  ...vault.routes,
  ...feedback.routes,
  ...company.routes,
  ...settings.routes,
  ...uploads.routes,
];
