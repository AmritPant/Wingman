// Serialized by chrome.scripting. This function must have no dependencies outside its body.
export function readChat(channel: string) {
  if (location.origin !== 'https://web.whatsapp.com' || document.hidden) return null;
  const main = document.querySelector('#main');
  const header = main?.querySelector('header');
  if (!main || !header) return null;

  function title() {
    const label = header?.querySelector<HTMLElement>('[data-testid="conversation-info-header-chat-title"]')
      ?? header?.querySelector<HTMLElement>('span[title]')
      ?? header?.querySelector<HTMLElement>('[dir="auto"]');
    return (label?.title || label?.innerText || '').trim().slice(0, 80);
  }
  const contact = title();
  const bubbles = () => [...main.querySelectorAll<HTMLElement>('.message-in, .message-out')]
    .filter(el => !el.closest('footer,aside,[aria-hidden="true"]'));
  const peer = (bubble: HTMLElement) => {
    const id = (bubble.closest('[data-id]') || bubble.querySelector('[data-id]'))?.getAttribute('data-id');
    return id?.match(/^(?:true|false)_([^_]+@[^_]+)_/)?.[1];
  };
  const visible = bubbles().filter(el => el.getClientRects().length);
  const latest = visible.at(-1);
  const chatId = latest && peer(latest);
  const group = Boolean(chatId?.endsWith('@g.us') || header.querySelector('[data-icon*="group"]'));
  if (visible.some(el => peer(el) && peer(el) !== chatId)) return null;

  const rows = [];
  for (const bubble of visible.slice(-100)) {
    const stamp = bubble.hasAttribute('data-pre-plain-text') ? bubble :
      bubble.querySelector<HTMLElement>('[data-pre-plain-text]');
    const scope = stamp ?? bubble;
    const selector = '.selectable-text, [data-testid="msg-text"]';
    const body = (scope.matches(selector) ? [scope] : [...scope.querySelectorAll<HTMLElement>(selector)])
      .find(el => !el.closest('[data-testid*="quoted"], [aria-hidden="true"]'));
    if (!body) continue;
    const clone = body.cloneNode(true) as HTMLElement;
    for (const tag of clone.querySelectorAll('img, br')) {
      tag.replaceWith(tag.tagName === 'BR' ? '\n' : tag.getAttribute('alt') ?? '');
    }
    clone.querySelectorAll('[aria-hidden="true"], [data-testid*="quoted"], [data-testid="msg-meta"]').forEach(n => n.remove());
    const text = clone.textContent?.trim();
    if (!text) continue;
    // The string after the closing bracket can contain a name/phone number. Drop it here.
    const when = stamp?.dataset.prePlainText?.match(/\[([^\]]+)\]/)?.[1] ?? '';
    rows.push({ from: bubble.classList.contains('message-out') ? 'me' : 'them', text, when } as const);
  }
  if (!rows.length) return null;

  // Only watch chat identity while this excerpt is on screen. No further message collection.
  // A port disconnect on tab navigation or panel close also tears down the guard.
  function attach(port: chrome.runtime.Port) {
    if (port.name !== channel) return;
    chrome.runtime.onConnect.removeListener(attach);
    clearTimeout(timeout);
    const check = () => {
      if (!header?.isConnected || title() !== contact || document.hidden) return false;
      if (!chatId) return latest?.isConnected;
      const last = bubbles().at(-1);
      return last && peer(last) === chatId;
    };
    const guard = () => {
      if (!check()) {
        stop();
        port.disconnect();
      }
    };
    const stop = () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', guard);
    };
    const observer = new MutationObserver(records => {
      if (!main?.isConnected || records.some(record => main.contains(record.target))) guard();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['data-id', 'title'] });
    document.addEventListener('visibilitychange', guard);
    port.onDisconnect.addListener(stop);
    if (check()) port.postMessage('ready');
    else guard();
  }
  chrome.runtime.onConnect.addListener(attach);
  const timeout = window.setTimeout(() => chrome.runtime.onConnect.removeListener(attach), 5000);
  return { contact, group, rows };
}
