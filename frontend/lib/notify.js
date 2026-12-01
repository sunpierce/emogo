// Three daily reminders (local notifications, no push server needed).
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const CHANNEL = 'checkins';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldShowAlert: true,          // older SDKs
    shouldPlaySound: true,
    shouldSetBadge: false
  })
});

export async function ensureNotificationPermission () {
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: 'Check-in reminders',
      importance: Notifications.AndroidImportance.HIGH
    });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return !!asked.granted;
}

const content = {
  title: 'EmoGo check-in 🧠',
  body: 'How are you feeling right now? It takes about 15 seconds.',
  data: { url: '/checkin' }
};

/** Replace all reminders with one daily notification per time. */
export async function scheduleDaily (times) {
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const t of times) {
    await Notifications.scheduleNotificationAsync({
      content,
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: t.hour,
        minute: t.minute,
        channelId: CHANNEL
      }
    });
  }
}

export async function cancelAll () {
  await Notifications.cancelAllScheduledNotificationsAsync();
}

export async function testReminder (seconds = 5) {
  await Notifications.scheduleNotificationAsync({
    content: { ...content, title: 'EmoGo test reminder' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds, channelId: CHANNEL }
  });
}

/** Next reminder time from the configured list (for display). */
export function nextReminder (times, now = new Date()) {
  const cands = times.map(t => {
    const d = new Date(now); d.setHours(t.hour, t.minute, 0, 0)
    if (d <= now) d.setDate(d.getDate() + 1)
    return d
  }).sort((a, b) => a - b)
  return cands[0] || null
}
