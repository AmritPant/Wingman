export interface Line {
  from: 'me' | 'them';
  text: string;
}
type DatedLine = Line & { when: string; uncertain?: boolean };

export const maxChars = 2000;
export const maxLines = 12;
export const tones = ['Natural', 'Warm', 'Playful', 'Direct'] as const;
export type Tone = typeof tones[number];

function numericDate(when: string) {
  // WhatsApp formats the copy timestamp using the UI locale. Ignore the time and bidi marks.
  const digits = when.replace(/[\u200e\u200f\u061c]/g, '').replace(/[٠-٩۰-۹०-९০-৯]/g, d =>
    String((d.charCodeAt(0) - (d.charCodeAt(0) >= 0x966 ? 6 : 0)) % 16));
  const match = digits.match(/\b(\d{1,4})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{1,4})\b/);
  if (!match) return;
  const [, a = '', b = '', c = ''] = match;
  if (a.length === 4) return { first: +c, second: +b, year: +a, iso: true };
  if (c.length !== 4 && c.length !== 2) return;
  return { first: +a, second: +b, year: +c + (c.length === 2 ? 2000 : 0), iso: false };
}

export function recent(rows: DatedLine[], now = new Date(), locale = navigator.language, includeOlder = false) {
  const dates = rows.map(row => numericDate(row.when));
  const order = new Intl.DateTimeFormat(locale).formatToParts(now)
    .find(part => part.type === 'day' || part.type === 'month')?.type;
  const evidence = dates.find(d => {
    if (!d || d.iso) return false;
    const month = Math.min(d.first, d.second);
    const day = Math.max(d.first, d.second);
    return month > 0 && month <= 12 && day > 12 && day <= new Date(d.year, month, 0).getDate();
  });
  const dayFirst = evidence ? evidence.first > 12 : order === 'day';
  const days = Array.from({ length: 3 }, (_, offset) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset));
  const messages: Line[] = [];
  let remaining = maxChars;
  let review = false;
  let trimmed = false;
  let skipped = false;
  let uncertain = false;
  for (let i = rows.length - 1; i >= 0 && messages.length < maxLines; i--) {
    const date = dates[i];
    const row = rows[i];
    if (!row) continue;
    if (!includeOlder) {
      if (!date) {
        skipped = true;
        continue;
      }
      const [day, month] = date.iso || dayFirst ? [date.first, date.second] : [date.second, date.first];
      if (!days.some(d => d.getDate() === day && d.getMonth() + 1 === month && d.getFullYear() === date.year)) continue;
      if (!date.iso && !evidence && day !== month && day <= 12) review = true;
    }
    if (row.uncertain) uncertain = true;
    if (row.text.length > remaining) {
      if (!messages.length) {
        messages.push({ from: row.from, text: row.text.slice(0, remaining - 1).trimEnd() + '…' });
        trimmed = true;
      }
      break;
    }
    messages.unshift({ from: row.from, text: row.text });
    remaining -= row.text.length;
  }
  return { messages, review, trimmed, skipped, uncertain };
}

export function parsePaste(input: string): Line[] {
  return input.split(/\r?\n/).filter(s => s.trim()).map(line => {
    const match = line.trim().match(/^(?:(?:me|you|them):\s*)/i);
    return { from: match && /^(me|you):/i.test(match[0]) ? 'me' : 'them',
      text: line.trim().slice(match?.[0].length ?? 0).trim() };
  });
}

export function valid(lines: Line[]) {
  return lines.length > 0 && lines.length <= maxLines &&
    lines.every(m => (m.from === 'me' || m.from === 'them') && m.text.trim()) &&
    lines.reduce((count, m) => count + m.text.length, 0) <= maxChars;
}
