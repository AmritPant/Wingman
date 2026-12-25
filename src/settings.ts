import { tones, type Tone } from './context.js';

export interface Settings {
  key: string;
  automatic: boolean;
  remember: boolean;
  tone: Tone;
}

// Read only the one assignment. Never evaluate shell syntax or interpolate other values.
export function importKey(contents: string) {
  const match = contents.match(/^[ \t]*(?:export[ \t]+)?SARVAM_API_KEY[ \t]*=[ \t]*(?:"([^"\s]+)"|'([^'\s]+)'|([^\s"'#]+))[ \t]*(?:#.*)?$/m);
  const value = match?.[1] || match?.[2] || match?.[3] || '';
  if (!/^[!-~]+$/.test(value) || /[$`]/.test(value)) return '';
  return value;
}

export async function loadSettings(): Promise<Settings> {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const local = await chrome.storage.local.get(['key', 'automatic', 'tone']);
  const session = await chrome.storage.session.get('key');
  return {
    key: String(session.key || local.key || ''),
    remember: Boolean(local.key),
    automatic: local.automatic !== false,
    tone: tones.find(t => t === local.tone) ?? 'Natural'
  };
}

export async function saveSettings(settings: Settings) {
  const { key, remember, automatic, tone } = settings;
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await chrome.storage.local.set({ automatic, tone });
  if (remember && key) {
    await chrome.storage.session.remove('key');
    await chrome.storage.local.set({ key });
  } else {
    await chrome.storage.local.remove('key');
    if (key) await chrome.storage.session.set({ key });
    else await chrome.storage.session.remove('key');
  }
}
