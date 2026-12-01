import { useCallback, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, useFocusEffect } from 'expo-router';
import { syncPending } from '../../lib/api';
import { C, loadConfig, parseTimes } from '../../lib/config';
import { stats } from '../../lib/db';
import { nextReminder } from '../../lib/notify';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

function Stat ({ label, row }) {
  return (
    <View style={s.stat}>
      <Text style={s.statN}>{row?.n ?? 0}</Text>
      <Text style={s.statL}>{label}</Text>
    </View>
  );
}

export default function Home () {
  const [cfg, setCfg] = useState(null);
  const [st, setSt] = useState(null);
  const [sync, setSync] = useState({ busy: false, msg: '' });

  const refresh = useCallback(async () => {
    setCfg(await loadConfig());
    setSt(await stats());
  }, []);

  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  const syncNow = async () => {
    setSync({ busy: true, msg: 'Uploading… (the server may need up to a minute to wake up)' });
    try {
      const r = await syncPending();
      setSync({ busy: false, msg: r.total === 0 ? 'Everything is already uploaded ✓' : `Uploaded ${r.sent} of ${r.total}${r.failed ? ` · ${r.lastError}` : ' ✓'}` });
    } catch (e) {
      setSync({ busy: false, msg: `Upload failed: ${e.message}` });
    }
    refresh();
  };

  const next = cfg?.reminders ? nextReminder(parseTimes(cfg.times)) : null;
  const first = [st?.sentiment?.first, st?.vlog?.first, st?.gps?.first].filter(Boolean).sort()[0];
  const last = [st?.sentiment?.last, st?.vlog?.last, st?.gps?.last].filter(Boolean).sort().pop();
  const spanH = first && last ? (new Date(last) - new Date(first)) / 36e5 : 0;

  return (
    <ScrollView style={s.page} contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={false} onRefresh={refresh} />}>
      <Text style={s.hello}>Hi {cfg?.participant || ''} 👋</Text>
      <Text style={s.sub}>EmoGo samples how you feel during the day: a quick mood check, a 1-second vlog and your location.</Text>

      <Link href='/checkin' asChild>
        <Pressable style={({ pressed }) => [s.cta, pressed && { opacity: 0.85 }]}>
          <Text style={s.ctaEmoji}>🧠</Text>
          <Text style={s.ctaText}>Start a check-in</Text>
          <Text style={s.ctaSub}>About 15 seconds</Text>
        </Pressable>
      </Link>

      <View style={s.card}>
        <Text style={s.cardTitle}>Today</Text>
        <Text style={s.line}><Text style={s.b}>{st?.todayCheckins ?? 0}</Text> of 3 check-ins done</Text>
        <Text style={s.line}>Next reminder: <Text style={s.b}>{next ? next.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'off'}</Text></Text>
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>Collected so far</Text>
        <View style={s.stats}>
          <Stat label='Sentiments' row={st?.sentiment} />
          <Stat label='Vlogs' row={st?.vlog} />
          <Stat label='GPS points' row={st?.gps} />
        </View>
        <Text style={s.small}>First: {fmt(first)}</Text>
        <Text style={s.small}>Last: {fmt(last)}  ·  span {spanH.toFixed(1)} h</Text>
      </View>

      <View style={[s.card, st?.pending ? { backgroundColor: C.warnSoft } : { backgroundColor: C.okSoft }]}>
        <Text style={s.cardTitle}>{st?.pending ? `${st.pending} record(s) waiting to upload` : 'All data uploaded ✓'}</Text>
        {!!sync.msg && <Text style={s.small}>{sync.msg}</Text>}
        <Pressable style={[s.btn, sync.busy && { opacity: 0.5 }]} disabled={sync.busy} onPress={syncNow}>
          <Text style={s.btnText}>{sync.busy ? 'Uploading…' : 'Upload now'}</Text>
        </Pressable>
        {!!cfg && (
          <Text style={s.link} onPress={() => Linking.openURL(`${cfg.apiBase}/export`)}>Open the data export page ↗</Text>
        )}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  hello: { fontSize: 26, fontWeight: '800', color: C.ink },
  sub: { color: C.muted, fontSize: 14, lineHeight: 20 },
  cta: { backgroundColor: C.accent, borderRadius: 20, paddingVertical: 22, alignItems: 'center', marginVertical: 4 },
  ctaEmoji: { fontSize: 36 },
  ctaText: { color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 4 },
  ctaSub: { color: '#e5ddff', fontSize: 13, marginTop: 2 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: C.line, gap: 4 },
  cardTitle: { fontWeight: '700', fontSize: 15, color: C.ink, marginBottom: 2 },
  line: { color: C.ink, fontSize: 14 },
  b: { fontWeight: '800' },
  stats: { flexDirection: 'row', justifyContent: 'space-between', marginVertical: 6 },
  stat: { flex: 1, alignItems: 'center' },
  statN: { fontSize: 26, fontWeight: '800', color: C.accent },
  statL: { color: C.muted, fontSize: 12 },
  small: { color: C.muted, fontSize: 12.5 },
  btn: { backgroundColor: C.ink, borderRadius: 12, paddingVertical: 10, alignItems: 'center', marginTop: 8 },
  btnText: { color: '#fff', fontWeight: '700' },
  link: { color: C.accent, fontWeight: '600', marginTop: 10, textAlign: 'center' }
});
