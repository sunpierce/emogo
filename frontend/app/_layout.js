import { useEffect } from 'react';
import { AppState } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { StatusBar } from 'expo-status-bar';
import { syncPending } from '../lib/api';
import { C, loadConfig, parseTimes } from '../lib/config';
import { getSetting, setSetting } from '../lib/db';
import { ensureNotificationPermission, scheduleDaily } from '../lib/notify';

export default function RootLayout () {
  const router = useRouter();

  useEffect(() => {
    // Tapping a reminder opens the check-in screen (also when the app was closed).
    const open = async (resp) => {
      const url = resp?.notification?.request?.content?.data?.url;
      if (!url) return;
      const key = `${resp.notification.request.identifier}@${resp.notification.date}`;
      if ((await getSetting('lastNotification', '')) === key) return;   // already handled on an earlier launch
      await setSetting('lastNotification', key);
      router.push(url);
    };
    Notifications.getLastNotificationResponseAsync().then(open).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(open);

    // First launch: ask for notification permission and schedule the 3 daily reminders.
    (async () => {
      const cfg = await loadConfig();
      if (cfg.reminders && (await getSetting('scheduledOnce', '0')) !== '1' && (await ensureNotificationPermission())) {
        await scheduleDaily(parseTimes(cfg.times));
        await setSetting('scheduledOnce', '1');
      }
    })().catch(() => {});

    // Upload anything still queued whenever the app comes to the foreground.
    syncPending().catch(() => {});
    const appSub = AppState.addEventListener('change', (s) => { if (s === 'active') syncPending().catch(() => {}); });
    return () => { sub.remove(); appSub.remove(); };
  }, [router]);

  return (
    <>
      <StatusBar style='dark' />
      <Stack screenOptions={{ headerTintColor: C.accent, contentStyle: { backgroundColor: C.bg } }}>
        <Stack.Screen name='(tabs)' options={{ headerShown: false }} />
        <Stack.Screen name='checkin' options={{ title: 'Check-in', presentation: 'modal' }} />
      </Stack>
    </>
  );
}
