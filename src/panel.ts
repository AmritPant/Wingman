import { recent, tones, valid, parsePaste, type Line } from './context.js';
import { readChat } from './reader.js';
import { suggest, ServiceError, type Suggestions } from './sarvam.js';
import { importKey, loadSettings, saveSettings } from './settings.js';
import { el, label, showLines, showSuggestions, showError, clearSuggestions, wipe } from './view.js';

const windowId = (await chrome.windows.getCurrent()).id!;
let settings = await loadSettings();
let lines: Line[] = [];
let source: 'chat' | 'paste' | 'sample' = 'chat';
let generation = 0;
let activeTabId: number | undefined;
let guard: chrome.runtime.Port | undefined;
let pending: AbortController | undefined;
let retryAt = 0;
const details = el<HTMLDetailsElement>('context');
const keyInput = el<HTMLInputElement>('key');
const env = el<HTMLInputElement>('env');
let imported = '';
const remember = el<HTMLInputElement>('remember');
const automatic = el<HTMLInputElement>('automatic');
const pasted = el<HTMLTextAreaElement>('pasted');

function view(section: 'empty' | 'paste' | 'conversation') {
  for (const id of ['empty', 'paste', 'conversation']) el(id).hidden = id !== section;
  el('foot').textContent = 'Only you can send a reply.';
}

function cancel() {
  pending?.abort();
  pending = undefined;
  el('loading').hidden = true;
}

function reset() {
  generation++;
  activeTabId = undefined;
  guard?.disconnect();
  guard = undefined;
  cancel();
  lines = [];
  wipe();
  window.scrollTo(0, 0);
}

function empty(reason?: string) {
  reset();
  view('empty');
  el('welcome').textContent = reason ? 'Choose a chat' : 'What should I say?';
  el('guide').textContent = reason ?? 'Open a chat in WhatsApp Web, then click Wingman in your toolbar for two replies and an idea for what to ask next.';
  el('connect').hidden = Boolean(settings.key);
  label('start', reason ? 'Read current chat' : 'Open WhatsApp Web', reason ? 'refresh' : 'arrow');
  el('start').onclick = reason ? () => capture() : () => {
    void chrome.tabs.create({ url: 'https://web.whatsapp.com/' });
  };
}

function changedChat() {
  empty('The chat changed, so the previous excerpt was cleared. Open a conversation and click Wingman again.');
}

function showActions() {
  const sample = source === 'sample';
  const count = lines.length;
  const last = lines.at(-1);
  const countLabel = count + (count === 1 ? ' message' : ' messages');
  const length = lines.reduce((sum, line) => sum + line.text.length, 0);
  const origin = sample ? 'Example chat' : source === 'paste' ? 'Pasted' : 'Last 3 days';
  el('metadata').textContent = origin + ' · ' + countLabel;
  el('lastSpeaker').textContent = details.open ? (sample ? 'Fictional example' : 'Review messages') :
    last ? (last.from === 'me' ? 'Your last message' : 'Last message') : 'No messages';
  el('snippet').textContent = last?.text ?? '';
  el('contextNote').textContent = sample ? 'Offline preview with prewritten replies.' :
    `${length.toLocaleString()} / 2,000 characters. Edit or remove private details.`;
  el('reread').hidden = source !== 'chat';
  el('again').hidden = sample;
  el('endExample').hidden = !sample;
  el('options').hidden = sample || Boolean(pending);
  el('request').hidden = sample || !el('result').hidden || Boolean(pending);
  el('share').textContent = settings.key ?
    `Share ${countLabel} and your tone with Sarvam AI for suggestions. Review the excerpt above.` :
    'Add your Sarvam key to get suggestions. Nothing has been shared.';
  const waiting = retryAt > Date.now();
  el<HTMLButtonElement>('ask').disabled = !valid(lines) || waiting;
  el<HTMLButtonElement>('again').disabled = waiting;
  label('ask', settings.key ? 'Suggest replies' : 'Connect Sarvam AI', 'spark');
  el('foot').textContent = sample ? 'Prewritten example · No data shared' :
    el('result').hidden ? 'Only you can send a reply.' : 'Sarvam 105B · Edit a draft before copying';
  for (const button of el('tones').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(settings.tone === button.textContent));
  }
}

function edited() {
  cancel();
  clearSuggestions();
  if (!lines.length) return empty();
  showError(valid(lines) ? '' : 'Remove empty lines or shorten the excerpt to 2,000 characters.');
  showActions();
}

function showConversation(name: string, note = '') {
  view('conversation');
  el('name').textContent = name;
  el('initial').textContent = Array.from(name)[0]?.toLocaleUpperCase() ?? 'W';
  el('notice').hidden = !note;
  el('notice').textContent = note;
  showLines(lines, source === 'sample', edited);
  showActions();
}

function results(output: Suggestions) {
  details.open = false;
  el('result').hidden = false;
  showSuggestions(output);
  showActions();
}

async function generate() {
  if (source === 'sample' || pending || !valid(lines) || retryAt > Date.now()) return;
  if (!settings.key) return openSettings();
  const request = new AbortController();
  pending = request;
  showError();
  details.open = false;
  el('loading').hidden = false;
  showActions();
  try {
    const output = await suggest(settings.key, lines, settings.tone, request.signal);
    if (pending !== request) return;
    pending = undefined;
    el('loading').hidden = true;
    results(output);
  } catch (error) {
    if (pending !== request) return;
    cancel();
    if (error instanceof ServiceError && error.cooldown) {
      retryAt = Date.now() + error.cooldown * 1000;
      window.setTimeout(showActions, error.cooldown * 1000 + 10);
    }
    showError(error instanceof ServiceError ? error.message : 'Couldn’t get suggestions. Try again.');
    showActions();
  }
}

async function capture(expectedId?: number) {
  reset();
  const version = generation;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (version !== generation) return;
    if (expectedId !== undefined && tab?.id !== expectedId) return changedChat();
    if (!tab?.id || !tab.url?.startsWith('https://web.whatsapp.com/')) return empty();
    activeTabId = tab.id;
    const channel = crypto.randomUUID();
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: readChat, args: [channel]
    });
    if (version !== generation) return;
    const chat = injection?.result;
    if (!chat) return empty('Open a WhatsApp conversation with text messages, wait for it to load, then read the chat again.');
    const excerpt = recent(chat.rows);
    if (!excerpt.messages.length) {
      return empty('No dated text from the last 3 days was found. Scroll to recent messages or paste a few lines instead.');
    }
    // Bind the excerpt to this document and chat before showing it or making a request.
    const port = chrome.tabs.connect(tab.id, { name: channel, documentId: injection.documentId });
    guard = port;
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (version === generation) changedChat();
    });
    const timeout = window.setTimeout(() => {
      if (version === generation) changedChat();
    }, 3500);
    function ready(message: unknown) {
      if (message !== 'ready' || version !== generation) return;
      port.onMessage.removeListener(ready);
      clearTimeout(timeout);
      source = 'chat';
      lines = excerpt.messages;
      const notes = [
        chat?.group && 'Group chat. Other speakers are labeled “Them”.',
        excerpt.review && 'Check the excerpt. The date format was ambiguous.',
        excerpt.skipped && 'Some messages without readable dates were left out.',
        excerpt.trimmed && 'The latest message was shortened to fit.'
      ].filter(Boolean).join(' ');
      showConversation(chat?.contact || 'WhatsApp chat', notes);
      if (expectedId !== undefined && settings.key && settings.automatic && !notes) void generate();
      else details.open = true;
    }
    port.onMessage.addListener(ready);
  } catch {
    if (version === generation) empty('Click the Wingman toolbar icon on WhatsApp Web to grant access to this tab.');
  }
}

function storageHelp() {
  el('storageHelp').textContent = remember.checked ?
    'Stores your key unencrypted in this Chrome profile until you forget it.' :
    'Your key stays in memory for this Chrome session only.';
}

function openSettings() {
  cancel();
  if (!el('conversation').hidden) showActions();
  el('settingsError').hidden = true;
  el('importStatus').hidden = true;
  el('settings').hidden = false;
  el('workspace').hidden = true;
  el('configure').hidden = true;
  keyInput.value = '';
  keyInput.placeholder = settings.key ? 'Key saved · Paste to replace' : 'Paste your API key';
  remember.checked = settings.remember;
  automatic.checked = settings.automatic;
  el('forget').hidden = !settings.key;
  storageHelp();
  window.scrollTo(0, 0);
  if (!settings.key) keyInput.focus();
}

function closeSettings() {
  imported = '';
  keyInput.value = '';
  el('workspace').hidden = false;
  el('configure').hidden = false;
  el('settings').hidden = true;
  el('connect').hidden = Boolean(settings.key);
  if (!el('conversation').hidden) showActions();
}

async function storeSettings(forget: boolean) {
  const key = forget ? '' : keyInput.value.trim() || imported || settings.key;
  const next = { key, automatic: automatic.checked, remember: !forget && remember.checked, tone: settings.tone };
  if (!forget && !/^[!-~]+$/.test(key)) {
    el('settingsError').textContent = 'Enter a Sarvam key without spaces.';
    el('settingsError').hidden = false;
    return;
  }
  try {
    await saveSettings(next);
    settings = next;
    closeSettings();
    if (forget) empty();
  } catch {
    el('settingsError').textContent = 'Chrome couldn’t save these settings. Try again.';
    el('settingsError').hidden = false;
  }
}

el('import').onclick = () => env.click();
env.onchange = async () => {
  const file = env.files?.[0];
  env.value = '';
  if (!file) return;
  const raw = file.size <= 65536 ? await file.text().catch(() => '') : '';
  if (el('settings').hidden) return;
  const key = importKey(raw);
  el('settingsError').hidden = Boolean(key);
  if (!key) {
    el('settingsError').textContent = 'Choose a file up to 64 KB containing SARVAM_API_KEY or paste your key.';
    return;
  }
  imported = key;
  keyInput.value = '';
  keyInput.placeholder = 'Key imported · Save to apply';
  el('importStatus').textContent = 'Read SARVAM_API_KEY locally. The file stays on this device.';
  el('importStatus').hidden = false;
};
keyInput.oninput = () => {
  imported = '';
  keyInput.placeholder = settings.key ? 'Key saved · Paste to replace' : 'Paste your API key';
  el('importStatus').hidden = true;
};
el('preferences').onsubmit = e => { e.preventDefault(); void storeSettings(false); };
el('forget').onclick = () => storeSettings(true);
el('back').onclick = closeSettings;
remember.onchange = storageHelp;
el('configure').onclick = el('connect').onclick = openSettings;
el('manual').onclick = () => { reset(); view('paste'); pasted.focus(); };
el('clear').onclick = el('cancelPaste').onclick = el('endExample').onclick = () => empty();
el('preview').onclick = () => {
  const parsed = parsePaste(pasted.value);
  if (!valid(parsed)) return showError('Use 1 to 12 nonempty messages with up to 2,000 characters in total.');
  reset();
  source = 'paste';
  lines = parsed;
  showConversation('Pasted chat');
  details.open = true;
};
el('example').onclick = () => {
  reset();
  lines = [
    { from: 'them', text: 'I finally signed up for music lessons!' },
    { from: 'me', text: 'Maa! When do you start?' },
    { from: 'them', text: 'Just got back from my first class 😊' }
  ];
  source = 'sample';
  showConversation('Maa');
  results({
    brief: 'How was it, Maa? 😊',
    personal: 'Maa, you did it! What was the first song they taught you?',
    mention: 'Ask what made her smile in class. It gives her room to tell you the story.'
  });
};
el('reread').onclick = () => capture();
el('ask').onclick = el('again').onclick = generate;
el('cancel').onclick = () => { cancel(); showActions(); };
details.ontoggle = () => {
  if (el('conversation').hidden) return;
  showActions();
  if (details.open) el('messages').scrollTop = el('messages').scrollHeight;
};
for (const tone of tones) {
  const button = document.createElement('button');
  button.textContent = tone;
  button.onclick = () => {
    settings.tone = tone;
    void chrome.storage.local.set({ tone });
    showActions();
    if (!el('result').hidden) void generate();
  };
  el('tones').append(button);
}

chrome.tabs.onActivated.addListener(info => {
  if (info.windowId === windowId && activeTabId !== undefined && info.tabId !== activeTabId) changedChat();
});
window.addEventListener('pagehide', reset);
chrome.storage.onChanged.addListener(async changes => {
  if (changes.key || changes.automatic || changes.tone) {
    settings = await loadSettings();
    el('connect').hidden = Boolean(settings.key);
    if (!el('conversation').hidden) showActions();
  }
});
async function takeClick() {
  const id = await chrome.runtime.sendMessage({ type: 'consume-click', windowId }).catch(() => null);
  if (typeof id === 'number') {
    closeSettings();
    await capture(id);
  }
}
chrome.runtime.onMessage.addListener(message => {
  if (message.type === 'wingman-click' && message.windowId === windowId) void takeClick();
});
empty();
await takeClick();
