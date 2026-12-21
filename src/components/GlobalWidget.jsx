import { useMemo } from 'react';
import { WIDGET_COMPONENTS, stClass } from './widgets/Widgets.jsx';
import { Sparkline } from './widgets/Sparkline.jsx';
import { formatValue, formatAge } from '../lib/format.js';
import { fnName, isDiscrete } from '../lib/dashboard.js';
import { loadHistory } from '../lib/history.js';
import { staleOf, staleProps } from '../lib/status.js';
import { mixFunctions, parseMixedTopic, mixedTopic, topicsByInstallation, mergeHistory } from '../lib/global.js';

/**
 * A ctx (see context/useInstallation.js) over several installations, for a global widget of its own: the widget
 * components ask it for values, live messages and history by the functions' mixed topics (@<iid>/<topic>), and it
 * asks each function's own installation. ctxs is the page's Map(iid -> installation ctx), version changes when one
 * of them does, state(iid) is 'loading' | 'access' | 'ok'.
 */
export function useMixedCtx(items, ctxs, version, { state, nameOf }) {
  const ids = useMemo(() => [...new Set(items.map((i) => i.iid))], [items]);
  // the installations whose live messages can be listened to; onLive itself is stable per installation
  const liveKey = ids.filter((id) => ctxs.get(id)?.onLive).join(',');
  const onLive = useMemo(
    () => (cb) => {
      const offs = ids.map((id) => ctxs.get(id)?.onLive?.((e) => cb({ ...e, topic: mixedTopic(id, e.topic) })));
      return () => offs.forEach((off) => off?.());
    },
    [liveKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return useMemo(() => {
    const parts = ids.map((id) => ctxs.get(id)).filter(Boolean);
    const { fns, missing } = mixFunctions(items, { rawOf: (id) => ctxs.get(id)?.raw, state, nameOf, nameOfFn: fnName });
    const raw = { devices: parts.flatMap((c) => c.raw?.devices || []), functions: parts.flatMap((c) => c.raw?.functions || []) };
    const valueOfTopic = (t) => {
      const m = parseMixedTopic(t);
      return m ? ctxs.get(m.iid)?.valueOfTopic(m.topic) || null : null;
    };
    const ctx = {
      raw,
      inst: { client_id: 'global' },
      dataVersion: parts.reduce((n, c) => n + (c.dataVersion || 0), 0),
      tick: version,
      valueOf: (f) => (f?.__iid ? ctxs.get(f.__iid)?.valueOf(f.__fn) || null : null),
      valueOfTopic,
      onLive,
      // each installation's own history, read side by side
      history: async (topics, from, to, opts) => {
        const by = topicsByInstallation(topics);
        const res = await Promise.all(
          [...by].map(([id, ts]) =>
            loadHistory(id, ctxs.get(id)?.inst?.client_id, ts, from, to, opts).then(
              (r) => ({ iid: id, res: r }),
              (error) => ({ iid: id, error }),
            ),
          ),
        );
        return mergeHistory(res);
      },
      // a global widget only shows values
      publish: () => false,
      notSent: () => 'Globala widgets kan inte styra',
    };
    return { ctx, fns, missing };
  }, [items, version, onLive]); // eslint-disable-line react-hooks/exhaustive-deps
}

const REASON = { loading: 'hämtar…', access: 'ingen åtkomst', gone: 'finns inte längre' };

/** Functions of a global widget that cannot be shown, and why. */
export function MissingNote({ missing, nameOf }) {
  const shown = missing.filter((m) => m.reason !== 'loading');
  if (!shown.length) return null;
  return (
    <div className="data-note">
      Visas inte: {shown.map((m) => `${m.label || `${nameOf(m.iid)} (funktion ${m.fid})`} - ${REASON[m.reason]}`).join(', ')}
    </div>
  );
}

/** Jämförelse: one row per function with its installation, value, status and a small curve. */
export function CompareWidget({ w, ctx }) {
  const fns = w.functions;
  const hours = Number(w.layout.hours) || 24;
  const spark = w.layout.spark !== false;
  if (!fns.length) return null;
  return (
    <ul className="g-compare">
      {fns.map((f) => {
        const v = ctx.valueOf(f);
        return (
          <li key={`${f.__iid}:${f.id}`} {...staleProps(f, ctx.raw)}>
            <a className="g-compare-name" href={`#/i/${f.__iid}`} title="Öppna installationens dashboard">
              {fnName(f)}
            </a>
            {spark && !isDiscrete(f) && (
              <span className="g-compare-spark">
                <Sparkline fn={f} ctx={ctx} iid={f.__iid} hours={hours} stats={false} />
              </span>
            )}
            <span className={`g-compare-val ${stClass(f, v?.value)}`} title={formatAge(v?.timestamp)}>
              {formatValue(f, v?.value)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The widget object the ordinary components expect, for a global widget of its own. */
export function customWidget(entry, fns, defaults) {
  const l = entry.layout;
  const name = String(l.name || '').trim() || (fns.length === 1 ? fnName(fns[0].__fn || fns[0]) : defaults.label);
  return {
    key: entry.key,
    type: l.type,
    kind: 'global',
    name,
    icon: l.icon || '',
    color: l.color || '',
    obj: fns[0] || null,
    functions: fns,
    layout: { ...l, w: l.w ?? defaults.w, h: l.h ?? defaults.h },
  };
}

export const componentFor = (type) => (type === 'compare' ? CompareWidget : WIDGET_COMPONENTS[type]);

/** Whether a single function's widget is silent (metric_monitor). */
export const silentOf = (w, raw) => (w.functions.length === 1 ? staleOf(w.functions[0], raw) : null);
