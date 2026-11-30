import { useEffect, useState } from 'react';
import { formatValue } from '../../lib/format.js';
import { sentText } from '../../lib/pending.js';

/**
 * A function's pending state ('main' or 'onoff'), kept up to date: drawn again when the state ends by itself (the
 * grace after a write, the time to wait, the time an unconfirmed write is shown), also without new values.
 * null when there is nothing to show.
 */
export function usePending(fn, ctx, kind = 'main') {
  const p = ctx.pendingOf ? ctx.pendingOf(fn, kind) : null;
  const [, redraw] = useState(0);
  const until = p?.until ?? null;
  useEffect(() => {
    if (until === null) return undefined;
    const ms = (until - Date.now() / 1000) * 1000 + 50;
    if (ms <= 0) return undefined;
    const id = setTimeout(() => redraw((n) => n + 1), Math.min(ms, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [until]);
  return p && p.state !== 'grace' ? p : null;
}

/**
 * The line under a control while it waits for the device, or when it never confirmed: "Väntar på 23,0 °C …" /
 * "Ej bekräftad: …". label(value) turns a value into text (default: the function's own format).
 */
export function PendingNote({ p, fn, label, compact = false }) {
  if (!p) return null;
  const text = (v) => (label ? label(v) : formatValue(fn, v));
  const reported = p.reported === undefined ? 'inget värde' : text(p.reported);
  const title =
    p.state === 'waiting'
      ? `Skickat ${text(p.target)} ${sentText(p.sentAt)}. Väntar på att enheten rapporterar det (rapporterar nu ${reported}).`
      : `Skickat ${text(p.target)} ${sentText(p.sentAt)}, men enheten har inte rapporterat det. Den rapporterar ${reported}.`;
  if (compact) return <span className={`pending-dot ${p.state}`} title={title} role="img" aria-label={p.state === 'waiting' ? 'Väntar' : 'Ej bekräftad'} />;
  return (
    <div className={`pending-note ${p.state}`} title={title} role="status">
      {p.state === 'waiting' ? (
        <>
          <span className="pending-dot waiting" aria-hidden="true" /> Väntar på {text(p.target)} · skickat {sentText(p.sentAt)}
        </>
      ) : (
        <>
          <span className="pending-dot unconfirmed" aria-hidden="true" /> Ej bekräftad: beställt {text(p.target)} ({sentText(p.sentAt)}), rapporterar {reported}
        </>
      )}
    </div>
  );
}

/**
 * A short mark for a status line, "● Ej bekräftad", that unfolds the whole explanation when tapped (touch, mouse
 * and keyboard alike) and folds it again on the next tap. what: what it is about, e.g. "Börvärde".
 */
export function PendingChip({ p, fn, what = '', label }) {
  const [open, setOpen] = useState(false);
  if (!p) return null;
  const text = (v) => (label ? label(v) : formatValue(fn, v));
  const reported = p.reported === undefined ? 'inget värde' : text(p.reported);
  // when it was sent is part of the mark itself, so it shows without a tap
  const short = `${what ? `${what} ` : ''}${p.state === 'waiting' ? 'väntar' : 'ej bekräftat'} · skickat ${sentText(p.sentAt)}`;
  const long =
    p.state === 'waiting'
      ? `Skickat ${text(p.target)} ${sentText(p.sentAt)}. Väntar på att enheten rapporterar det, den rapporterar nu ${reported}.`
      : `Skickat ${text(p.target)} ${sentText(p.sentAt)}, men enheten har inte rapporterat det. Den rapporterar ${reported}.`;
  return (
    <span className={`pending-chip ${p.state} ${open ? 'open' : ''}`}>
      <button type="button" className="link-btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`pending-dot ${p.state}`} aria-hidden="true" /> {short.charAt(0).toUpperCase() + short.slice(1)}
      </button>
      {open && <span className="pending-more">{long}</span>}
    </span>
  );
}
