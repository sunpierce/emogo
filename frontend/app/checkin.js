// One check-in = sentiment questionnaire -> 1-second vlog -> GPS, saved locally then uploaded.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { CameraView, useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { Directory, File, Paths } from 'expo-file-system';
import { syncPending } from '../lib/api';
import { C, ENERGY, MOODS, loadConfig } from '../lib/config';
import { addRecord, uuid } from '../lib/db';

function Scale ({ title, options, value, onChange }) {
  return (
    <View style={s.card}>
      <Text style={s.q}>{title}</Text>
      <View style={s.scale}>
        {options.map(o => (
          <Pressable key={o.v} onPress={() => onChange(o.v)} style={[s.opt, value === o.v && s.optOn]}
            accessibilityRole='button' accessibilityState={{ selected: value === o.v }} accessibilityLabel={o.label}>
            <Text style={s.optFace}>{o.face}</Text>
            <Text style={[s.optLabel, value === o.v && { color: C.accent, fontWeight: '700' }]}>{o.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// Move the recording out of the cache folder so a later retry can still upload it.
function keepVideo (uri, name) {
  try {
    const dir = new Directory(Paths.document, 'vlogs');
    if (!dir.exists) dir.create();
    const ext = (uri.match(/\.(\w+)$/) || [, 'mp4'])[1];
    const dest = new File(dir, `${name}.${ext}`);
    new File(uri).copy(dest);
    return dest.uri;
  } catch {
    return uri;                       // fall back to the cache file
  }
}

function Steps ({ step }) {
  const names = ['Feelings', 'Vlog', 'Save'];
  return (
    <View style={s.steps}>
      {names.map((n, i) => (
        <View key={n} style={[s.stepPill, i === step && s.stepOn, i < step && s.stepDone]}>
          <Text style={[s.stepText, (i <= step) && { color: '#fff' }]}>{i < step ? '✓ ' : `${i + 1}. `}{n}</Text>
        </View>
      ))}
    </View>
  );
}

export default function Checkin () {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [mood, setMood] = useState(null);
  const [energy, setEnergy] = useState(null);
  const [note, setNote] = useState('');

  // camera
  const camRef = useRef(null);
  const [camPerm, requestCam] = useCameraPermissions();
  const [micPerm, requestMic] = useMicrophonePermissions();
  const [camReady, setCamReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [video, setVideo] = useState(null);
  const [camError, setCamError] = useState('');

  // save
  const [saveState, setSaveState] = useState({ phase: 'idle', msg: '' });

  useEffect(() => { setCamReady(false); }, [step]);

  const record = async () => {
    if (!camRef.current || recording) return;
    setCamError(''); setRecording(true);
    const safety = setTimeout(() => { try { camRef.current?.stopRecording(); } catch {} }, 3000);
    try {
      const started = Date.now();
      const res = await camRef.current.recordAsync({ maxDuration: 1 });   // stops by itself after 1 s
      const secs = Math.min(1, (Date.now() - started) / 1000) || 1;
      if (!res?.uri) throw new Error('No video was returned');
      setVideo({ uri: res.uri, duration: Math.round(secs * 10) / 10 });
    } catch (e) {
      setCamError(e?.message || String(e));
    } finally {
      clearTimeout(safety);
      setRecording(false);
    }
  };

  const getLocation = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') throw new Error('Location permission denied');
    try {
      const pos = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000))
      ]);
      return pos.coords;
    } catch {
      const last = await Location.getLastKnownPositionAsync();
      if (last) return last.coords;
      throw new Error('Could not get a location fix');
    }
  };

  const save = async () => {
    setSaveState({ phase: 'saving', msg: 'Getting your location…' });
    const { participant } = await loadConfig();
    const checkinId = uuid();
    const clientTime = new Date().toISOString();
    const notes = [];
    await addRecord({ checkinId, type: 'sentiment', clientTime, payload: { participant, mood, energy, note: note.trim() || null } });
    if (video) {
      await addRecord({ checkinId, type: 'vlog', clientTime, fileUri: keepVideo(video.uri, checkinId), payload: { participant, duration_s: video.duration } });
    }
    try {
      const c = await getLocation();
      await addRecord({ checkinId, type: 'gps', clientTime, payload: { participant, lat: c.latitude, lng: c.longitude, accuracy: c.accuracy ?? null } });
    } catch (e) {
      notes.push(`GPS not saved: ${e.message}`);
    }
    setSaveState({ phase: 'uploading', msg: 'Saved on your phone. Uploading…' });
    try {
      const r = await syncPending();
      const ok = r.failed === 0;
      setSaveState({ phase: 'done', ok, msg: ok ? 'Saved and uploaded ✓' : `Saved on your phone. Upload will retry later (${r.lastError}).`, notes });
    } catch (e) {
      setSaveState({ phase: 'done', ok: false, msg: `Saved on your phone. Upload will retry later (${e.message}).`, notes });
    }
  };

  // ------------------------------------------------------------- step 1: questionnaire
  if (step === 0) {
    return (
      <ScrollView style={s.page} contentContainerStyle={s.content} keyboardShouldPersistTaps='handled'>
        <Steps step={0} />
        <Scale title='How do you feel right now?' options={MOODS} value={mood} onChange={setMood} />
        <Scale title='How energetic do you feel?' options={ENERGY} value={energy} onChange={setEnergy} />
        <View style={s.card}>
          <Text style={s.q}>Anything on your mind? <Text style={s.muted}>(optional)</Text></Text>
          <TextInput style={s.input} value={note} onChangeText={setNote} placeholder='e.g. just finished a lab meeting'
            maxLength={300} multiline />
        </View>
        <Pressable style={[s.primary, !(mood && energy) && s.disabled]} disabled={!(mood && energy)} onPress={() => setStep(1)}>
          <Text style={s.primaryText}>Next: 1-second vlog →</Text>
        </Pressable>
      </ScrollView>
    );
  }

  // ------------------------------------------------------------- step 2: 1-second vlog
  if (step === 1) {
    const needPerm = !camPerm?.granted || !micPerm?.granted;
    return (
      <View style={[s.page, s.content]}>
        <Steps step={1} />
        {needPerm
          ? (
            <View style={s.card}>
              <Text style={s.q}>Camera and microphone access</Text>
              <Text style={s.muted}>EmoGo records a 1-second selfie video at each check-in.</Text>
              <Pressable style={s.primary} onPress={async () => { await requestCam(); await requestMic(); }}>
                <Text style={s.primaryText}>Allow camera & microphone</Text>
              </Pressable>
              <Pressable onPress={() => setStep(2)}><Text style={s.skip}>Skip the vlog this time</Text></Pressable>
            </View>
            )
          : (
            <>
              <View style={s.camWrap}>
                {video
                  ? <View style={s.recorded}><Text style={s.recordedText}>✓ {video.duration}-second vlog recorded</Text></View>
                  : <CameraView ref={camRef} style={s.cam} facing='front' mode='video' mute={false}
                      onCameraReady={() => setCamReady(true)}
                      onMountError={(e) => setCamError(e?.message || 'Camera failed to start')} />}
                {recording && <View style={s.recBadge}><Text style={s.recText}>● REC</Text></View>}
              </View>
              {!!camError && <Text style={s.err}>{camError}</Text>}
              {video
                ? (
                  <View style={s.row}>
                    <Pressable style={[s.secondary, { flex: 1 }]} onPress={() => setVideo(null)}><Text style={s.secondaryText}>Retake</Text></Pressable>
                    <Pressable style={[s.primary, { flex: 2, marginTop: 0 }]} onPress={() => setStep(2)}><Text style={s.primaryText}>Use this vlog →</Text></Pressable>
                  </View>
                  )
                : (
                  <Pressable style={[s.record, (!camReady || recording) && s.disabled]} disabled={!camReady || recording} onPress={record}>
                    <Text style={s.primaryText}>{recording ? 'Recording…' : camReady ? '● Record 1 second' : 'Starting camera…'}</Text>
                  </Pressable>
                  )}
              <Pressable onPress={() => setStep(2)}><Text style={s.skip}>Skip the vlog this time</Text></Pressable>
            </>
            )}
      </View>
    );
  }

  // ------------------------------------------------------------- step 3: save (+ GPS)
  const m = MOODS.find(o => o.v === mood); const en = ENERGY.find(o => o.v === energy);
  return (
    <ScrollView style={s.page} contentContainerStyle={s.content}>
      <Steps step={2} />
      <View style={s.card}>
        <Text style={s.q}>Your check-in</Text>
        <Text style={s.line}>Mood: {m?.face} {m?.label}</Text>
        <Text style={s.line}>Energy: {en?.face} {en?.label}</Text>
        {!!note.trim() && <Text style={s.line}>Note: {note.trim()}</Text>}
        <Text style={s.line}>Vlog: {video ? `✓ ${video.duration} s` : 'skipped'}</Text>
        <Text style={s.line}>Location: captured when you tap Save</Text>
      </View>

      {saveState.phase === 'idle' && (
        <Pressable style={s.primary} onPress={save}><Text style={s.primaryText}>Save check-in</Text></Pressable>
      )}
      {(saveState.phase === 'saving' || saveState.phase === 'uploading') && (
        <View style={[s.card, s.center]}>
          <ActivityIndicator color={C.accent} />
          <Text style={s.muted}>{saveState.msg}</Text>
        </View>
      )}
      {saveState.phase === 'done' && (
        <View style={[s.card, { backgroundColor: saveState.ok ? C.okSoft : C.warnSoft }]}>
          <Text style={s.q}>{saveState.ok ? 'Thanks! 🎉' : 'Saved 👍'}</Text>
          <Text style={s.line}>{saveState.msg}</Text>
          {saveState.notes?.map(n => <Text key={n} style={s.err}>{n}</Text>)}
          <Pressable style={s.primary} onPress={() => router.back()}><Text style={s.primaryText}>Done</Text></Pressable>
        </View>
      )}
      {Platform.OS === 'ios' && saveState.phase === 'idle' && (
        <Text style={s.muted}>Your data is stored on this phone first and uploaded to the study server.</Text>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  steps: { flexDirection: 'row', gap: 6 },
  stepPill: { flex: 1, paddingVertical: 6, borderRadius: 999, backgroundColor: C.line, alignItems: 'center' },
  stepOn: { backgroundColor: C.accent },
  stepDone: { backgroundColor: C.ok },
  stepText: { fontSize: 12.5, fontWeight: '700', color: C.muted },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: C.line, gap: 6 },
  center: { alignItems: 'center' },
  q: { fontSize: 16, fontWeight: '700', color: C.ink },
  muted: { color: C.muted, fontSize: 13 },
  line: { color: C.ink, fontSize: 14 },
  scale: { flexDirection: 'row', gap: 6, marginTop: 4 },
  opt: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: C.line },
  optOn: { borderColor: C.accent, backgroundColor: C.accentSoft },
  optFace: { fontSize: 26 },
  optLabel: { fontSize: 10.5, color: C.muted, marginTop: 2, textAlign: 'center' },
  input: { borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 10, minHeight: 60, color: C.ink, textAlignVertical: 'top' },
  primary: { backgroundColor: C.accent, borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 6 },
  primaryText: { color: '#fff', fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.45 },
  secondary: { borderRadius: 14, paddingVertical: 14, alignItems: 'center', borderWidth: 1, borderColor: C.line, backgroundColor: C.card },
  secondaryText: { color: C.ink, fontWeight: '700', fontSize: 16 },
  record: { backgroundColor: '#e5484d', borderRadius: 14, paddingVertical: 16, alignItems: 'center' },
  row: { flexDirection: 'row', gap: 8 },
  skip: { color: C.muted, textAlign: 'center', marginTop: 10, textDecorationLine: 'underline' },
  camWrap: { flex: 1, minHeight: 300, borderRadius: 20, overflow: 'hidden', backgroundColor: '#000' },
  cam: { flex: 1 },
  recorded: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.okSoft },
  recordedText: { fontSize: 18, fontWeight: '700', color: C.ok },
  recBadge: { position: 'absolute', top: 12, left: 12, backgroundColor: '#e5484d', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 },
  recText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  err: { color: C.danger, fontSize: 13 }
});
