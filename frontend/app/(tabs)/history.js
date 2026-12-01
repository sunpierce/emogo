import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { C, ENERGY, MOODS } from '../../lib/config';
import { listRecords } from '../../lib/db';

const ICON = { sentiment: '💬', vlog: '🎥', gps: '📍' };

function describe (r) {
  const p = r.payload;
  if (r.type === 'sentiment') {
    const m = MOODS.find(o => o.v === p.mood); const e = ENERGY.find(o => o.v === p.energy);
    return `${m?.face} ${m?.label} · ${e?.face} ${e?.label}${p.note ? ` · “${p.note}”` : ''}`;
  }
  if (r.type === 'gps') return `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${p.accuracy ? ` (±${Math.round(p.accuracy)} m)` : ''}`;
  if (r.type === 'vlog') return `${p.duration_s ?? 1}-second video`;
  return '';
}

export default function History () {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await listRecords(500)); } finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <FlatList
      style={s.page}
      contentContainerStyle={s.content}
      data={rows}
      keyExtractor={r => r.id}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      ListHeaderComponent={<Text style={s.head}>{rows.length} records on this phone · newest first</Text>}
      ListEmptyComponent={<Text style={s.empty}>No check-ins yet. Start one from the Home tab.</Text>}
      renderItem={({ item: r }) => (
        <View style={s.row}>
          <Text style={s.icon}>{ICON[r.type]}</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.time}>{new Date(r.client_time).toLocaleString()}</Text>
            <Text style={s.desc}>{describe(r)}</Text>
            {!r.synced && !!r.error && <Text style={s.err} numberOfLines={2}>{r.error}</Text>}
          </View>
          <Text style={[s.badge, r.synced ? s.ok : s.wait]}>{r.synced ? 'uploaded' : 'waiting'}</Text>
        </View>
      )}
    />
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, gap: 8, paddingBottom: 40 },
  head: { color: C.muted, marginBottom: 4 },
  empty: { color: C.muted, textAlign: 'center', marginTop: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.card, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: C.line },
  icon: { fontSize: 22 },
  time: { fontWeight: '700', color: C.ink, fontSize: 13.5 },
  desc: { color: C.muted, fontSize: 13 },
  err: { color: C.danger, fontSize: 11.5 },
  badge: { fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: 'hidden' },
  ok: { color: C.ok, backgroundColor: C.okSoft },
  wait: { color: C.warn, backgroundColor: C.warnSoft }
});
