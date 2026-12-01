import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { pingServer, syncPending } from '../../lib/api';
import { C, DEFAULT_API, DEFAULT_PARTICIPANT, DEFAULT_TIMES, loadConfig, parseTimes } from '../../lib/config';
import { listRecords, setSetting } from '../../lib/db';
import { cancelAll, ensureNotificationPermission, scheduleDaily, testReminder } from '../../lib/notify';

function Field ({ label, hint, ...props }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput style={s.input} autoCapitalize='none' autoCorrect={false} {...props} />
      {!!hint && <Text style={s.hint}>{hint}</Text>}
    </View>
  );
}

export default function Settings () {
  const [participant, setParticipant] = useState(DEFAULT_PARTICIPANT);
  const [apiBase, setApiBase] = useState(DEFAULT_API);
  const [times, setTimes] = useState(DEFAULT_TIMES);
  const [reminders, setReminders] = useState(true);
  const [msg, setMsg] = useState('');

  useFocusEffect(useCallback(() => {
    loadConfig().then(c => { setParticipant(c.participant); setApiBase(c.apiBase); setTimes(c.times); setReminders(c.reminders); });
  }, []));

  const save = async () => {
    const parsed = parseTimes(times);
    if (reminders && parsed.length === 0) { Alert.alert('Reminder times', 'Use HH:MM, separated by commas, e.g. 09:00, 14:00, 20:00'); return; }
    await setSetting('participant', participant.trim() || DEFAULT_PARTICIPANT);
    await setSetting('apiBase', apiBase.trim().replace(/\/+$/, '') || DEFAULT_API);
    await setSetting('times', parsed.map(t => `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`).join(', '));
    await setSetting('reminders', reminders ? '1' : '0');
    if (reminders) {
      const ok = await ensureNotificationPermission();
      if (!ok) { setMsg('Saved, but notifications are not allowed. Enable them in the phone settings.'); return; }
      await scheduleDaily(parsed);
      setMsg(`Saved ✓ ${parsed.length} daily reminders scheduled.`);
    } else {
      await cancelAll();
      setMsg('Saved ✓ Reminders are off.');
    }
  };

  const test = async () => {
    setMsg('Contacting the server… (it may need up to a minute to wake up)');
    try {
      const r = await pingServer();
      setMsg(r.ok ? 'Server and database are reachable ✓' : `Server answered: ${JSON.stringify(r)}`);
    } catch (e) { setMsg(`Server not reachable: ${e.message}`); }
  };

  const reminderTest = async () => {
    if (!(await ensureNotificationPermission())) { setMsg('Notifications are not allowed.'); return; }
    await testReminder(5);
    setMsg('A test reminder will appear in 5 seconds. You can lock the phone to see it.');
  };

  const exportLocal = async () => {
    try {
      const rows = await listRecords(100000);
      const f = new File(Paths.cache, 'emogo_export.json');
      if (f.exists) f.delete();
      f.create();
      f.write(JSON.stringify({ exported_at: new Date().toISOString(), participant, records: rows }, null, 2));
      await Sharing.shareAsync(f.uri, { mimeType: 'application/json', dialogTitle: 'Export EmoGo data' });
    } catch (e) { Alert.alert('Export failed', e.message); }
  };

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps='handled'>
      <View style={s.card}>
        <Field label='Participant ID' value={participant} onChangeText={setParticipant} autoCapitalize='characters' />
        <Field label='Server URL' value={apiBase} onChangeText={setApiBase} keyboardType='url' hint='Your FastAPI backend (no trailing slash)' />
      </View>

      <View style={s.card}>
        <View style={s.rowBetween}>
          <Text style={s.label}>Daily reminders</Text>
          <Switch value={reminders} onValueChange={setReminders} trackColor={{ true: C.accent }} />
        </View>
        <Field label='Reminder times' value={times} onChangeText={setTimes} editable={reminders} hint='Three times a day, e.g. 09:00, 14:00, 20:00' />
      </View>

      <Pressable style={s.primary} onPress={save}><Text style={s.primaryText}>Save settings</Text></Pressable>
      {!!msg && <Text style={s.msg}>{msg}</Text>}

      <View style={s.card}>
        <Text style={s.label}>Tools</Text>
        <Pressable style={s.btn} onPress={test}><Text style={s.btnText}>Test server connection</Text></Pressable>
        <Pressable style={s.btn} onPress={reminderTest}><Text style={s.btnText}>Send a test reminder (5 s)</Text></Pressable>
        <Pressable style={s.btn} onPress={async () => { const r = await syncPending(); setMsg(`Uploaded ${r.sent}/${r.total}${r.failed ? ` · ${r.lastError}` : ''}`); }}>
          <Text style={s.btnText}>Upload waiting records</Text>
        </Pressable>
        <Pressable style={s.btn} onPress={exportLocal}><Text style={s.btnText}>Export my data (JSON)</Text></Pressable>
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: C.line, gap: 10 },
  label: { fontWeight: '700', color: C.ink },
  hint: { color: C.muted, fontSize: 12 },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, color: C.ink, fontSize: 15 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  primary: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  primaryText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  msg: { color: C.ink, textAlign: 'center' },
  btn: { borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  btnText: { color: C.ink, fontWeight: '600' }
});
