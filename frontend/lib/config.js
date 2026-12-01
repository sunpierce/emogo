import Constants from 'expo-constants';
import { getSetting } from './db';

const extra = Constants.expoConfig?.extra || {};
export const DEFAULT_API = extra.apiBase || 'https://emogo-backend-yuanchang.onrender.com';
export const DEFAULT_PARTICIPANT = extra.participant || 'R14946006';
export const DEFAULT_TIMES = '09:00, 14:00, 20:00';

export async function loadConfig () {
  return {
    apiBase: (await getSetting('apiBase', DEFAULT_API)).replace(/\/+$/, ''),
    participant: await getSetting('participant', DEFAULT_PARTICIPANT),
    times: await getSetting('times', DEFAULT_TIMES),
    reminders: (await getSetting('reminders', '1')) === '1'
  };
}

/** "09:00, 14:00, 20:00" -> [{hour: 9, minute: 0}, ...] (invalid entries are dropped) */
export function parseTimes (text) {
  return String(text).split(/[,\s]+/).map(s => s.match(/^(\d{1,2}):(\d{2})$/)).filter(Boolean)
    .map(m => ({ hour: +m[1], minute: +m[2] })).filter(t => t.hour < 24 && t.minute < 60);
}

export const MOODS = [
  { v: 1, face: '😞', label: 'Very bad' },
  { v: 2, face: '🙁', label: 'Bad' },
  { v: 3, face: '😐', label: 'Okay' },
  { v: 4, face: '🙂', label: 'Good' },
  { v: 5, face: '😄', label: 'Very good' }
];
export const ENERGY = [
  { v: 1, face: '🪫', label: 'Exhausted' },
  { v: 2, face: '😴', label: 'Tired' },
  { v: 3, face: '🙂', label: 'Okay' },
  { v: 4, face: '⚡️', label: 'Energetic' },
  { v: 5, face: '🚀', label: 'Very energetic' }
];

export const C = {
  bg: '#f6f5fb', card: '#ffffff', ink: '#17151f', muted: '#6b6880', line: '#e6e3f0',
  accent: '#6d4aff', accentSoft: '#eee9ff', ok: '#127a3a', okSoft: '#e3f5ea', warn: '#9a5b00', warnSoft: '#fff3dc', danger: '#b42318'
};
