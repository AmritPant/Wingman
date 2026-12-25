// Serialized by chrome.scripting. Keep dependencies inside this function.
export function readChat(channel: string) {
  if (location.origin !== 'https://web.whatsapp.com' || document.hidden) return { error: 'inactive' } as const;
  const main = document.querySelector<HTMLElement>('#main');
  const header = main?.querySelector('header');
  if (!main || !header) return { error: 'no-chat' } as const;

  function title() {
    const label = header?.querySelector<HTMLElement>('[data-testid="conversation-info-header-chat-title"]')
      ?? header?.querySelector<HTMLElement>('span[title]')
      ?? header?.querySelector<HTMLElement>('[dir="auto"]');
    return (label?.title || label?.innerText || '').trim().slice(0, 80);
  }
  const contact = title();
  const stampSelector = '[data-pre-plain-text]';
  const textSelector = '.selectable-text, [data-testid="selectable-text"], [data-testid="msg-text"]';
  const bubbleSelector = '.message-in, .message-out, [data-testid="msg-container"]';
  const exclude = 'header, footer, aside, [contenteditable="true"], [aria-hidden="true"], ' +
    '[data-testid*="quoted"], [data-testid="msg-meta"], [data-testid="link-preview"]';

  // Modern rows use opaque IDs. Older rows sometimes expose the direction and a peer ID.
  // Keep both ID formats inside the page. Never use an opaque ID as a conversation ID.
  function legacyId(row: HTMLElement) {
    return row.dataset.id?.match(/^(true|false)_([^_]+@[^_]+)_/);
  }
  function direction(row: HTMLElement, bubble: HTMLElement, stamp: HTMLElement | null) {
    const legacy = legacyId(row);
    if (legacy) return legacy[1] === 'true' ? 'me' : 'them';
    if (bubble.matches('.message-out')) return 'me';
    if (bubble.matches('.message-in')) return 'them';
    const icon = (name: string) => {
      const marker = row.querySelector(`[data-icon="${name}"], [data-testid="${name}"]`);
      return marker && !marker.closest('[data-testid*="quoted"]');
    };
    if (icon('tail-out') || icon('msg-check') || icon('msg-dblcheck') || icon('msg-dblcheck-ack')) return 'me';
    if (icon('tail-in')) return 'them';

    // Consecutive messages often have no tail. Compare the bubble with its own full-width
    // row, not the viewport (the panel itself changes the viewport width).
    const track = row.closest('[role="row"]') ?? main!;
    const bounds = track.getBoundingClientRect();
    const rtl = getComputedStyle(track).direction === 'rtl';
    for (const el of [bubble, stamp]) {
      if (!el) continue;
      const box = el.getBoundingClientRect();
      const left = box.left - bounds.left;
      const right = bounds.right - box.right;
      if (box.width && Math.abs(left - right) > Math.max(16, bounds.width * 0.06)) {
        return (left > right) !== rtl ? 'me' : 'them';
      }
    }
    return undefined;
  }

  // Select the actual text first. Both a wrapper and its child may be selectable.
  // A message needs a timestamp or a recognized message container in this chat.
  const rows = [];
  const seen = new Set<HTMLElement>();
  const peers = new Set<string>();
  let anchor: HTMLElement | undefined;
  for (const body of main.querySelectorAll<HTMLElement>(textSelector)) {
    if (body.closest(exclude) || !body.getClientRects().length) continue;
    const stamp = body.closest<HTMLElement>(stampSelector);
    const container = body.closest<HTMLElement>(bubbleSelector);
    if (!stamp && !container) continue;
    const bubble = container ?? stamp!;
    const row = bubble.closest<HTMLElement>('[data-id]') ?? bubble;
    const message = stamp ?? bubble;
    if (seen.has(message)) continue;
    const clone = body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(exclude).forEach(n => n.remove());
    for (const tag of clone.querySelectorAll('img, br')) {
      tag.replaceWith(tag.tagName === 'BR' ? '\n' : tag.getAttribute('alt') ?? '');
    }
    const text = clone.textContent?.trim();
    if (!text) continue;
    seen.add(message);
    const peer = legacyId(row)?.[2];
    if (peer) peers.add(peer);
    if (peers.size > 1) return { error: 'mixed' } as const;
    const speaker = direction(row, bubble, stamp);
    const when = stamp?.dataset.prePlainText?.match(/\[([^\]]+)\]/)?.[1] ?? '';
    rows.push({ from: speaker ?? 'them', text, when, uncertain: !speaker } as const);
    anchor = row;
  }
  if (!anchor) {
    const media = main.querySelector('[data-testid="media-album"], [data-testid="image-thumb"], audio, video');
    return { error: media ? 'media' : 'no-text' } as const;
  }

  // Hold a reference to a rendered row. Opaque IDs are per message and can change
  // as the list is recycled, even when a different chat has the same display name.
  const reference = anchor;
  const rowId = reference.dataset.id;
  const group = [...peers].some(p => p.endsWith('@g.us')) ||
    Boolean(header.querySelector('[data-icon*="group"], [data-testid*="group"]'));
  function attach(port: chrome.runtime.Port) {
    if (port.name !== channel) return;
    chrome.runtime.onConnect.removeListener(attach);
    clearTimeout(timeout);
    const check = () => !document.hidden && header?.isConnected && title() === contact &&
      main?.contains(reference) && reference.dataset.id === rowId;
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
  return { contact, group, rows: rows.slice(-100) };
}
