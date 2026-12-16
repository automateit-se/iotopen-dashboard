import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isOlder } from '../lib/latest.js';
import { lynx, getToken, normTopic } from '../api/lynx.js';
import { createMqtt, defaultMqttUrl } from '../api/mqtt.js';
import { config } from '../api/config.js';
import { buildWidgets, controlTopic, readLayout, readLogo, writeLayout } from '../lib/dashboard.js';
import { pendingState, pendingTimeout, sameValue, topicPairs } from '../lib/pending.js';
import { EXECUTOR, TIME_ASK, TIME_REPLY, TIME_WAIT_MS } from '../lib/schedule.js';
import { createLayoutStore } from '../lib/layoutStore.js';
import { createMqttStore, mqttFilters } from '../lib/mqttWidget.js';
import { refreshLocalStatus, setLocalBridge } from '../components/LocalBar.jsx';
import { BRIDGE_STATUS, EDGE_NOT_SENT, bridgeSince, edgeStale, nextEdge } from '../lib/edge.js';

const POLL_MS = 30000; // REST polling only while MQTT is not live
const STRUCTURE_DEBOUNCE_MS = 1000; // bulk edits emit many evt/*/updated – reload once
// IoT Open publishes "<client_id>/evt/<x>/updated" (payload {}) when something in the installation changes,
// metadata included. Verified against Lynx: functionx, devicex, installation and file.
const STRUCTURE_EVENTS = ['evt/functionx/updated', 'evt/devicex/updated'];
const INSTALLATION_EVENT = 'evt/installation/updated';
const FILE_EVENT = 'evt/file/updated';
const SCHEDULE_EVENT = 'evt/schedule/updated'; // a schedule was added, changed or removed (checked against Lynx)
const EVENTS = [...STRUCTURE_EVENTS, INSTALLATION_EVENT, FILE_EVENT, SCHEDULE_EVENT];

/**
 * Everything for one installation:
 *   REST snapshot (installation incl. meta, devices, functions, latest status, layout file)
 *   + live values over MQTT ("<client_id>/<topic_read>")
 *   + changes over MQTT ("<client_id>/evt/{devicex,functionx,installation,file}/updated") -> re-read only
 *     what changed. Nothing is polled while MQTT is live.
 *   + the topics of MQTT widgets ("<client_id>/<topic filter>" from the layout file), kept as raw messages.
 *   + the edge client's connection to IoT Open ("<client_id>/box/event/status", see lib/edge.js).
 */
export function useInstallation(iid) {
  const [inst, setInst] = useState(null);
  // bumped when IoT Open says the installation's files changed (image widgets read the file list again)
  const [fileVersion, setFileVersion] = useState(0);
  // bumped after a reconnect: widgets with history read it again, as messages may have been missed meanwhile
  const [dataVersion, setDataVersion] = useState(0);
  const [raw, setRaw] = useState(null); // { devices, functions }
  const [layout, setLayout] = useState({ version: 2, widgets: {} });
  // { loaded, readError, saving, saveError } of the layout file (see lib/layoutStore.js)
  const [layoutStatus, setLayoutStatus] = useState({ loaded: false, readError: null, saving: false, saveError: null });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [liveState, setLiveState] = useState('off');
  const [tick, setTick] = useState(0); // bumps when values change (throttled)
  const [logo, setLogo] = useState(null); // object URL of dashboard-logo.png, null = IoT Open default
  const [edge, setEdge] = useState(null); // { up, since } of the edge client, null until its bridge has said
  // schedules for the edge app Schemaläggare: read only once a schedule widget is on the dashboard
  const [schedules, setSchedules] = useState(null);
  const [schedulesError, setSchedulesError] = useState(null);
  const wantSchedules = useRef(false);
  // questions about the gateway's time waiting for their answer: id -> resolve
  const timeAsks = useRef(new Map());
  const edgeRef = useRef(null);

  const byTopic = useRef(new Map());
  const listeners = useRef(new Set());
  const mqttRef = useRef(null);
  const instRef = useRef(null);
  const rawRef = useRef(null);
  const mqttStore = useRef(null);
  if (!mqttStore.current) mqttStore.current = createMqttStore();
  const filtersRef = useRef([]); // topic filters of the MQTT widgets
  const watched = useRef(new Map()); // topic -> Set of listeners: topics a widget follows itself (e.g. live/…)
  // the topics whose values are kept (functions' read topics and the edge client's status): nothing else that
  // arrives, e.g. under an MQTT widget's wildcard, grows the store of values
  const knownRef = useRef(new Set());
  // pending: the functions' read/write pairs by read topic, the writes a read has confirmed since (write topic ->
  // time of the write), and the confirmations already looked up in the log (see pendingOf)
  const pairsByRead = useRef(new Map());
  const acks = useRef(new Map());
  const looked = useRef(new Set());

  // the layout file: read, compared and written (queued) in one place, per installation
  const layoutStore = useMemo(
    () =>
      createLayoutStore({
      read: () => readLayout(iid),
      write: (next, expectHash) => writeLayout(iid, next, expectHash),
      onLayout: setLayout,
      onStatus: setLayoutStatus,
      }),
    [iid],
  );
  /** Edits the layout: fn(newest layout) -> next layout. Resolves once written; rejects when not saved. */
  const updateLayout = useCallback((fn) => layoutStore.update(fn), [layoutStore]);

  const bump = useRef(null);
  const scheduleTick = useCallback(() => {
    if (bump.current) return;
    bump.current = setTimeout(() => {
      bump.current = null;
      setTick((t) => t + 1);
    }, 150);
  }, []);

  const updateSubscriptions = useCallback(() => {
    const i = instRef.current;
    const r = rawRef.current;
    if (!i || !r || !mqttRef.current) return;
    // read topics for the values, write topics for what was ordered (pending, see lib/pending.js)
    const pairs = r.functions.flatMap((f) => topicPairs(f, controlTopic).map((p) => ({ ...p, fn: f, read: normTopic(p.read), write: normTopic(p.write) })));
    pairsByRead.current = new Map();
    for (const p of pairs) pairsByRead.current.set(p.read, [...(pairsByRead.current.get(p.read) || []), p]);
    const topics = [...new Set([...r.functions.flatMap((f) => [f.meta?.topic_read, f.meta?.topic_read_onoff]).filter(Boolean), ...pairs.map((p) => p.write)])]
      .map((t) => `${i.client_id}/${normTopic(t)}`);
    const widgetTopics = [...filtersRef.current, ...watched.current.keys()].map((t) => `${i.client_id}/${t}`);
    const bridge = `${i.client_id}/${BRIDGE_STATUS}`;
    knownRef.current = new Set([...topics.map(normTopic), BRIDGE_STATUS]);
    mqttRef.current.setSubscriptions([...topics, ...widgetTopics, ...EVENTS.map((e) => `${i.client_id}/${e}`), bridge, `${i.client_id}/${TIME_REPLY}`]);
  }, []);

  /** Reads structure + values (+ layout unless skipped). Newer live values are kept. */
  const load = useCallback(
    async ({ withLayout = true, quiet = false } = {}) => {
      if (!quiet) setLoading(true);
      try {
        const [installation, devices, functions, statuses] = await Promise.all([
          lynx.installation(iid),
          lynx.devices(iid),
          lynx.functions(iid),
          lynx.status(iid).catch(() => []),
          withLayout ? layoutStore.refresh() : null,
        ]);
        for (const s of statuses || []) {
          const old = byTopic.current.get(s.topic);
          if (!old || (old.timestamp || 0) <= (s.timestamp || 0)) byTopic.current.set(s.topic, s);
        }
        // installationinfo carries client_id; the single installation endpoint should too, but be safe
        const merged = { ...(instRef.current || {}), ...installation };
        if (!merged.client_id) {
          const info = ((await lynx.installations()) || []).find((x) => x.id === Number(iid));
          if (info) merged.client_id = info.client_id;
        }
        instRef.current = merged;
        rawRef.current = { devices: devices || [], functions: functions || [] };
        setInst(merged);
        setRaw(rawRef.current);
        setError(null);
        updateSubscriptions();
        setTick((t) => t + 1);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [iid, updateSubscriptions, layoutStore],
  );

  /** Installation metadata only (title, colours, admins). */
  const reloadInstallation = useCallback(async () => {
    try {
      const installation = await lynx.installation(iid);
      instRef.current = { ...instRef.current, ...installation };
      setInst(instRef.current);
    } catch {
      /* next event or reconnect retries */
    }
  }, [iid]);

  /** The installation's schedules for the edge app (lib/schedule.js); kept when a read fails. */
  const reloadSchedules = useCallback(async () => {
    try {
      setSchedules((await lynx.schedules(iid, EXECUTOR)) || []);
      setSchedulesError(null);
    } catch (e) {
      setSchedulesError(e);
    }
  }, [iid]);

  /** Layout file only; shown only when its content changed, and only once no own save is queued. */
  const reloadLayout = useCallback(() => layoutStore.refresh(), [layoutStore]);

  /** Logo file; downloaded only when its hash changed. */
  const logoRef = useRef({ hash: null, url: null });
  const reloadLogo = useCallback(async () => {
    let next;
    try {
      next = await readLogo(iid, logoRef.current.hash);
    } catch {
      return; /* keep what is shown */
    }
    if (next && !next.blob) return;
    if (logoRef.current.url) URL.revokeObjectURL(logoRef.current.url);
    logoRef.current = next ? { hash: next.hash, url: URL.createObjectURL(next.blob) } : { hash: null, url: null };
    setLogo(logoRef.current.url);
  }, [iid]);
  useEffect(() => {
    reloadLogo();
    return () => {
      if (logoRef.current.url) URL.revokeObjectURL(logoRef.current.url);
      logoRef.current = { hash: null, url: null };
      setLogo(null);
    };
  }, [reloadLogo]);

  const timers = useRef({});
  const debounce = (name, fn) => {
    clearTimeout(timers.current[name]);
    timers.current[name] = setTimeout(fn, STRUCTURE_DEBOUNCE_MS);
  };

  const onMessage = useCallback(
    (fullTopic, payload, { retained = false, text = '' } = {}) => {
      const m = /^(\d+)\/(.*)$/.exec(fullTopic);
      if (!m || String(instRef.current?.client_id) !== m[1]) return;
      // the edge app Schemaläggare's answer about the gateway's time (see askGatewayTime)
      if (m[2] === TIME_REPLY) {
        const id = String(payload?.msg ?? '').split(';')[0];
        timeAsks.current.get(id)?.(payload);
        return;
      }
      // a topic a widget follows itself: straight to it, not kept as a value (e.g. a live stream that IoT Open does not store)
      const own = watched.current.get(m[2]);
      if (own) {
        own.forEach((fn) => fn(payload, m[2]));
        return;
      }
      if (m[2] === BRIDGE_STATUS) {
        // the outage's start: the status API's time for the topic when the retained state matches it
        const next = nextEdge(edgeRef.current, payload, Date.now() / 1000, bridgeSince(payload, { retained, known: byTopic.current.get(m[2]) }));
        if (next !== edgeRef.current) {
          edgeRef.current = next;
          setEdge(next);
          if (config.local) setLocalBridge(next.up);
        }
        // and on, as a value: a function may show the edge client's status
      }
      // MQTT widgets: the raw message, for every topic (a widget may show a function's topic too)
      if (!m[2].startsWith('evt/')) mqttStore.current.add(m[2], text, { retained, filters: filtersRef.current });
      if (STRUCTURE_EVENTS.includes(m[2])) return debounce('structure', () => load({ withLayout: false, quiet: true }));
      if (m[2] === INSTALLATION_EVENT) return debounce('installation', reloadInstallation);
      if (m[2] === SCHEDULE_EVENT) return wantSchedules.current ? debounce('schedule', reloadSchedules) : undefined;
      if (m[2] === FILE_EVENT) return debounce('file', () => (reloadLayout(), reloadLogo(), setFileVersion((n) => n + 1)));
      // a topic only an MQTT widget listens to: the widget's store above has it
      if (!knownRef.current.has(m[2])) return scheduleTick();
      const entry = {
        topic: m[2],
        value: payload?.value,
        msg: payload?.msg || '',
        // a retained message without its own time (e.g. a bare "1") is not new: keep the time the status API
        // gave for the topic, so the widget does not claim it just happened
        timestamp: Number(payload?.timestamp) || (retained && byTopic.current.get(m[2])?.timestamp) || Date.now() / 1000,
      };
      // an older message is history (e.g. an import of old values): the log has it, the widgets keep the latest value
      if (isOlder(byTopic.current.get(m[2]), entry)) return;
      byTopic.current.set(m[2], entry);
      // a read that shows what was last written confirms it (it may change again later, e.g. by hand)
      for (const p of pairsByRead.current.get(m[2]) || []) {
        const w = byTopic.current.get(p.write);
        if (w && sameValue(p.fn, w.value, entry.value, p.kind) && entry.timestamp >= (w.timestamp || 0) - 2) acks.current.set(p.write, w.timestamp);
      }
      listeners.current.forEach((fn) => fn(entry));
      scheduleTick();
    },
    [load, reloadInstallation, reloadLayout, reloadLogo, reloadSchedules, scheduleTick], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // initial load
  useEffect(() => {
    byTopic.current = new Map();
    acks.current = new Map();
    looked.current = new Set();
    wantSchedules.current = false;
    setSchedules(null);
    setSchedulesError(null);
    mqttStore.current.clear();
    instRef.current = null;
    rawRef.current = null;
    edgeRef.current = null;
    setInst(null);
    setRaw(null);
    setEdge(null);
    setLayout(layoutStore.get());
    setLayoutStatus(layoutStore.status());
    load();
  }, [load, layoutStore]);

  // MQTT widgets: subscribe to their topics whenever the layout changes
  const filterKey = JSON.stringify(mqttFilters(layout));
  useEffect(() => {
    filtersRef.current = JSON.parse(filterKey);
    mqttStore.current.prune(filtersRef.current);
    updateSubscriptions();
  }, [filterKey, updateSubscriptions]);

  // MQTT connection while this installation is open
  useEffect(() => {
    if (!config.liveUpdates) return;
    const client = createMqtt({ url: defaultMqttUrl(), token: getToken(), onMessage, onState: setLiveState });
    mqttRef.current = client;
    updateSubscriptions();
    return () => {
      client.close();
      mqttRef.current = null;
      Object.values(timers.current).forEach(clearTimeout);
      setLiveState('off');
    };
  }, [onMessage, updateSubscriptions]);

  /**
   * Everything that may have changed without an event reaching us (offline, polling): values, structure, meta,
   * layout, and the files - image widgets, backgrounds and the logo read them again.
   */
  const reloadAll = useCallback(() => {
    load({ quiet: true });
    if (wantSchedules.current) reloadSchedules();
    setFileVersion((n) => n + 1);
    reloadLogo();
  }, [load, reloadLogo, reloadSchedules]);

  // REST polling only while MQTT is not live; after a reconnect, re-read so nothing is missed
  const liveRef = useRef(liveState);
  useEffect(() => {
    // (re)connected: anything that changed while offline – values, structure, meta, layout – is read once
    if (liveState === 'live' && liveRef.current !== 'live' && rawRef.current) {
      reloadAll();
      setDataVersion((n) => n + 1);
    }
    // local mode: the app's own status (session, IoT Open) when the connection to it changes
    if (config.local && liveState !== liveRef.current) refreshLocalStatus();
    liveRef.current = liveState;
  }, [liveState, reloadAll]);
  useEffect(() => {
    const t = setInterval(() => {
      if (liveRef.current !== 'live') reloadAll();
      else setTick((x) => x + 1); // refresh "x min ago"
    }, POLL_MS);
    return () => clearInterval(t);
  }, [reloadAll]);

  /** Follows a topic of the installation (without the client id) that is no function's: fn(payload) per message. */
  const watchTopic = useCallback(
    (topic, fn) => {
      const t = normTopic(topic);
      if (!watched.current.has(t)) watched.current.set(t, new Set());
      watched.current.get(t).add(fn);
      updateSubscriptions();
      return () => {
        const set = watched.current.get(t);
        set?.delete(fn);
        if (set && !set.size) watched.current.delete(t);
        updateSubscriptions();
      };
    },
    [updateSubscriptions],
  );

  const onLive = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);

  /**
   * true when a command to the topic would only reach an offline edge client: in the cloud, while the bridge is
   * down, unless a function written on that topic has had a value since (it then has another source). Locally the
   * dashboard talks to the edge client's own broker, so commands still work.
   */
  const edgeBlocks = useCallback((topicWrite) => {
    const e = edgeRef.current;
    if (config.local || !e || e.up !== false) return false;
    const t = normTopic(topicWrite);
    const fns = (rawRef.current?.functions || []).filter((f) => Object.entries(f.meta || {}).some(([k, v]) => k.startsWith('topic_write') && v && normTopic(v) === t));
    const reads = fns.flatMap((f) => [f.meta?.topic_read, f.meta?.topic_read_onoff]).filter(Boolean);
    return !reads.some((r) => !edgeStale(e, byTopic.current.get(normTopic(r))));
  }, []);

  /**
   * Publishes a value (and optional msg) to "<client_id>/<topic_write>". Returns false when it was not sent: MQTT
   * is not connected, or the edge client that would carry it is offline (notSent says which).
   */
  const publish = useCallback((topicWrite, value, msg = '') => {
    const i = instRef.current;
    if (!i || !mqttRef.current || edgeBlocks(topicWrite)) return false;
    const payload = { value: Number.isFinite(Number(value)) ? Number(value) : value, timestamp: Math.floor(Date.now() / 1000), ...(msg ? { msg } : {}) };
    const sent = mqttRef.current.publish(`${i.client_id}/${normTopic(topicWrite)}`, payload);
    // what was ordered, at once: pending does not wait for the broker to echo it
    if (sent) {
      byTopic.current.set(normTopic(topicWrite), { topic: normTopic(topicWrite), ...payload, timestamp: Date.now() / 1000 });
      scheduleTick();
    }
    return sent;
  }, [edgeBlocks, scheduleTick]);

  /**
   * Asks the edge app Schemaläggare for the gateway's time. Resolves { payload, sent, received } (this device's
   * clock in ms), or rejects with a reason in Swedish: not sent (MQTT, the edge client offline) or no answer.
   */
  const askGatewayTime = useCallback(
    () =>
      new Promise((resolve, reject) => {
        const id = Math.random().toString(36).slice(2, 10);
        const sent = Date.now();
        const timer = setTimeout(() => {
          timeAsks.current.delete(id);
          reject(new Error(`Gatewayen svarade inte inom ${TIME_WAIT_MS / 1000} s. Edge-klienten kan vara offline.`));
        }, TIME_WAIT_MS);
        timeAsks.current.set(id, (payload) => {
          clearTimeout(timer);
          timeAsks.current.delete(id);
          resolve({ payload, sent, received: Date.now() });
        });
        if (!publish(TIME_ASK, sent, id)) {
          clearTimeout(timer);
          timeAsks.current.delete(id);
          reject(new Error(edgeRef.current?.up === false ? 'Edge-klienten är offline: frågan kan inte skickas.' : 'Ingen MQTT-anslutning: frågan kan inte skickas.'));
        }
      }),
    [publish],
  );

  /** Why the last publish was refused, for the widget's error line. */
  const notSent = useCallback(() => (edgeRef.current?.up === false && !config.local ? EDGE_NOT_SENT : 'Ingen MQTT-anslutning'), []);

  const valueOfTopic = useCallback((topic) => (topic ? byTopic.current.get(normTopic(topic)) || null : null), []);
  const valueOf = useCallback((fn) => valueOfTopic(fn?.meta?.topic_read), [valueOfTopic]);

  /**
   * The pending state of a function ('main', or 'onoff' for a dimmer's on/off), see lib/pending.js. An unconfirmed
   * write this page has not seen confirmed may have been confirmed before it was opened: the read topic's log
   * since the write is looked up once.
   */
  const pendingOf = useCallback(
    (fn, kind = 'main') => {
      const pair = topicPairs(fn, controlTopic).find((p) => p.kind === kind);
      if (!pair) return null;
      const read = byTopic.current.get(normTopic(pair.read)) || null;
      const write = byTopic.current.get(normTopic(pair.write)) || null;
      const p = pendingState(fn, { read, write, kind, acked: acks.current.get(normTopic(pair.write)) ?? null, timeout: pendingTimeout(fn) });
      const key = `${normTopic(pair.write)}|${write?.timestamp}`;
      if (p?.state === 'unconfirmed' && !looked.current.has(key)) {
        looked.current.add(key);
        lynx
          .log(iid, { from: Math.floor(p.sentAt) - 2, to: Math.ceil(Date.now() / 1000), topics: [normTopic(pair.read)], limit: 500 })
          .then((res) => {
            if ((res?.data || []).some((e) => sameValue(fn, e.value, write.value, kind))) {
              acks.current.set(normTopic(pair.write), write.timestamp);
              scheduleTick();
            }
          })
          .catch(() => {});
      }
      return p;
    },
    [iid, scheduleTick],
  );

  /** MQTT widgets: latest message per topic matching a filter, the newest of them, and the recent log. */
  const mqtt = useMemo(
    () => ({
      latest: (filter) => mqttStore.current.latest(filter),
      newest: (filter) => mqttStore.current.newest(filter),
      log: (filter, n) => mqttStore.current.log(filter, n),
    }),
    [],
  );

  const widgets = useMemo(() => (raw ? buildWidgets(raw, layout) : []), [raw, layout]);

  // the schedules are read the first time a schedule widget is on the dashboard (then kept up to date by events)
  const hasSchedule = widgets.some((w) => w.type === 'schedule');
  useEffect(() => {
    if (hasSchedule && !wantSchedules.current) {
      wantSchedules.current = true;
      reloadSchedules();
    }
  }, [hasSchedule, reloadSchedules]);

  return { inst, raw, layout, updateLayout, layoutStatus, reloadLayout, widgets, logo, reloadLogo, error, loading, liveState, tick, valueOf, valueOfTopic, pendingOf, schedules, schedulesError, reloadSchedules, askGatewayTime, onLive, watchTopic, publish, notSent, edge, mqtt, reload: load, fileVersion, dataVersion };
}
