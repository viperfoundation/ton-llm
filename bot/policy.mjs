// Pure reply policy: who the bot answers, the marker, and rate limits. No I/O.
export const markerFor = (name, sha) => `AI · ${name} · sha256 ${sha.slice(0, 8)}`;
export const isAI = text => /^AI · /.test(text || ''); // any bot's marker, not only ours: avoids bot loops

// Returns the prompt to answer, or null. self = {key, name, domain}.
export function dmPrompt(msg, self) {
  if (msg.direction !== 'received' || msg.peer_key === self.key || isAI(msg.text)) return null;
  return clean(msg.text);
}

export function roomPrompt(ev, self) {
  if (ev.kind !== 'message' || ev.actor?.key === self.key || isAI(ev.text)) return null;
  const tags = [self.key, self.name && '@' + self.name, self.domain].filter(Boolean).map(s => s.toLowerCase());
  const lower = (ev.text || '').toLowerCase();
  if (!tags.some(t => lower.includes(t))) return null; // rooms: only when mentioned
  let text = ev.text;
  for (const t of tags) text = text.replace(new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), '');
  return clean(text);
}

const clean = s => { const t = (s || '').replace(/\s+/g, ' ').trim().slice(0, 200); return t || null; };

// Sliding-window limiter: at most `max` hits per `windowMs` per key.
export function limiter(max, windowMs, now = Date.now) {
  const hits = new Map();
  return key => {
    const t = now(), list = (hits.get(key) || []).filter(x => t - x < windowMs);
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(t); hits.set(key, list); return true;
  };
}

// Cut to the core's DM plaintext limit (community.MaxDMPlaintextBytes = 1400) on a UTF-8 boundary.
export function fit(text, maxBytes = 1400) {
  const enc = new TextEncoder();
  while (enc.encode(text).length > maxBytes) text = text.slice(0, -1);
  return text;
}
