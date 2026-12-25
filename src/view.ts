import type { Line } from './context.js';
import type { Suggestions } from './sarvam.js';

export function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

export function label(button: string, text: string, icon: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const use = document.createElementNS(svg.namespaceURI, 'use');
  use.setAttribute('href', '#' + icon);
  svg.append(use);
  el(button).replaceChildren(svg, text);
}

export function showError(message = '') {
  el('problem').textContent = message;
  el('problem').hidden = !message;
}

function template(id: string) {
  const template = el<HTMLTemplateElement>(id);
  return template.content.firstElementChild!.cloneNode(true) as HTMLElement;
}

export function showLines(lines: Line[], sample: boolean, changed: () => void) {
  el('messages').replaceChildren(...lines.map((line, i) => {
    const item = template('line');
    const select = item.querySelector('select')!;
    const text = item.querySelector('textarea')!;
    const remove = item.querySelector('button')!;
    select.setAttribute('aria-label', `Speaker ${i + 1}`);
    select.value = line.from;
    select.disabled = sample;
    select.onchange = () => {
      line.from = select.value === 'me' ? 'me' : 'them';
      changed();
    };
    text.setAttribute('aria-label', `Message ${i + 1}`);
    text.value = line.text;
    text.readOnly = sample;
    text.oninput = () => {
      line.text = text.value;
      changed();
    };
    remove.setAttribute('aria-label', `Remove message ${i + 1}`);
    remove.hidden = sample;
    remove.onclick = () => {
      lines.splice(i, 1);
      showLines(lines, sample, changed);
      changed();
    };
    return item;
  }));
}

export function showSuggestions(suggestions: Suggestions) {
  el('drafts').replaceChildren(...(['brief', 'personal'] as const).map(field => {
    const card = template('card');
    const title = field === 'brief' ? 'Short & simple' : 'More personal';
    card.querySelector('strong')!.textContent = title;
    const text = card.querySelector('textarea')!;
    text.value = suggestions[field];
    text.setAttribute('aria-label', title + ' draft');
    text.spellcheck = false;
    const copy = card.querySelector('button')!;
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(text.value);
        const caption = copy.querySelector('span')!;
        const icon = copy.querySelector('use')!;
        caption.textContent = 'Copied';
        icon.setAttribute('href', '#tick');
        setTimeout(() => {
          caption.textContent = 'Copy';
          icon.setAttribute('href', '#copy');
        }, 1800);
      } catch {
        text.focus();
        text.select();
        showError('Clipboard unavailable. Use your keyboard to copy the selected reply.');
      }
    };
    return card;
  }));
  el('mention').textContent = suggestions.mention;
}

export function clearSuggestions() {
  el('drafts').replaceChildren();
  el('mention').textContent = '';
  el('result').hidden = true;
}

export function wipe() {
  clearSuggestions();
  showError();
  el('messages').replaceChildren();
  for (const id of ['lastSpeaker', 'snippet', 'initial', 'name', 'metadata', 'notice', 'share']) {
    el(id).textContent = '';
  }
  el<HTMLTextAreaElement>('pasted').value = '';
  el<HTMLDetailsElement>('context').open = false;
  el('loading').hidden = true;
  el('notice').hidden = true;
}
