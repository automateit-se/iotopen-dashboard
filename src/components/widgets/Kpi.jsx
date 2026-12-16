import { useEffect, useMemo, useState } from 'react';
import { normTopic } from '../../api/lynx.js';
import { loadBuckets } from '../../lib/history.js';
import { unitOf, isHidden, devName } from '../../lib/dashboard.js';
import { energyFunctions } from '../../lib/energy.js';
import { staleReason } from '../../lib/fresh.js';
import { config } from '../../api/config.js';
import {
  KPI_PERIODS,
  counterFunctions,
  toKwh,
  spotFunction,
  priceUnit,
  batteries,
  kpiRange,
  kpiBuckets,
  energyPer,
  sumSeries,
  pricesPer,
  computeKpi,
  ratedPower,
  isPowerProduced,
  powerEnergyPer,
  checkProducer,
  missingOf,
  producerKpi,
  formatEnergy,
  formatKw,
  formatShare,
  formatMoney,
  formatUnitPrice,
  formatCycles,
  formatHour,
} from '../../lib/kpi.js';
import { useQuietReload } from './useQuiet.js';

const RELOAD = 5 * 60 * 1000; // ms

/** One key figure: the label, the value and an optional line under it. */
function Row({ label, value, sub, tone }) {
  return (
    <div className="kpi-row">
      <span className="kpi-label">{label}</span>
      <strong className={`kpi-value${tone ? ` ${tone}` : ''}`}>{value}</strong>
      {sub && <span className="kpi-sub small muted">{sub}</span>}
    </div>
  );
}

function Group({ title, children, note }) {
  return (
    <section className="kpi-group">
      <h4>{title}</h4>
      {children}
      {note && <p className="kpi-note small muted">{note}</p>}
    </section>
  );
}

/**
 * Nyckeltal energi: energy, power peaks, money at the spot price and the battery for today, this week, this month or this
 * year, from the meter readings with dashboard.energy = bought, sold, produced, charged or discharged, the spot
 * price function and the battery metadata on the devices. The period can be changed by anyone without saving.
 */
export function KpiWidget({ w, ctx, iid }) {
  const [period, setPeriod] = useState(() => (KPI_PERIODS.some(([id]) => id === w.layout.period) ? w.layout.period : 'month'));
  useEffect(() => {
    if (KPI_PERIODS.some(([id]) => id === w.layout.period)) setPeriod(w.layout.period);
  }, [w.layout.period]);
  const counters = useMemo(() => counterFunctions(ctx.raw?.functions, isHidden), [ctx.raw]);
  const spot = useMemo(() => spotFunction(ctx.raw?.functions, w.layout.spot), [ctx.raw, w.layout.spot]);
  const battery = useMemo(() => batteries(ctx.raw?.devices), [ctx.raw]);
  const rated = useMemo(() => ratedPower(ctx.raw?.devices), [ctx.raw]);
  const socFns = useMemo(() => energyFunctions(ctx.raw?.functions, isHidden).soc, [ctx.raw]);
  // the battery level now: silent functions and values older than an edge outage are left out
  const why = staleReason(ctx, config.local);
  const socs = socFns.filter((f) => !why(f)).map((f) => Number(ctx.valueOf(f)?.value)).filter(Number.isFinite);
  const soc = socs.length ? socs.reduce((a, b) => a + b, 0) / socs.length : null;

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), RELOAD);
    return () => clearInterval(t);
  }, []);
  const quiet = useQuietReload(ctx.dataVersion);
  const [data, setData] = useState(null); // { key, range, series, prices, unit }
  const [err, setErr] = useState('');
  const fnKey = Object.entries(counters)
    .map(([r, l]) => `${r}:${l.map((f) => f.id).join('+')}`)
    .join(',');
  const ratedKey = [...rated].map(([id, kw]) => `${id}=${kw}`).join(',');
  const key = `${period}|${fnKey}|${spot?.id ?? ''}|${ratedKey}`;

  useEffect(() => {
    if (!quiet()) setData((d) => (d?.key === key ? d : null));
    let alive = true;
    setErr('');
    const range = kpiRange(period);
    const buckets = kpiBuckets(range);
    const client = ctx.inst?.client_id;
    const load = async () => {
      // all meters at the same time. A produced power function: the energy is estimated from the mean per hour
      const one = async (f, role) => {
        const topic = normTopic(f.meta?.topic_read);
        if (!topic) return null;
        const unit = unitOf(f);
        if (role === 'produced' && isPowerProduced(f, unit)) {
          const d = await loadBuckets(iid, client, topic, range.from, range.to, 'avg', range.interval);
          return { f, power: true, per: powerEnergyPer(buckets, d.points, unit, range.to) };
        }
        const d = await loadBuckets(iid, client, topic, range.from, range.to, 'last', range.interval, { before: true });
        const pts = d.points.map((p) => ({ ts: p.ts, value: toKwh(unit, p.value) })).filter((p) => p.value !== null);
        return { f, power: false, per: energyPer(buckets, pts) };
      };
      const roles = Object.entries(counters);
      const loaded = await Promise.all(roles.map(([role, list]) => Promise.all(list.map((f) => one(f, role)))));
      const series = {};
      const produced = { estimated: false, missing: 0, bad: 0, devices: new Map() };
      roles.forEach(([role], i) => {
        const got = loaded[i].filter(Boolean);
        if (role === 'produced') {
          // each producer checked against its rated power (producer.power_kw on its device)
          for (const g of got) {
            const dev = String(g.f.meta?.device_id ?? '');
            const kw = rated.get(dev) ?? null;
            if (g.power) {
              produced.estimated = true;
              produced.missing = Math.max(produced.missing, missingOf(g.per, buckets, range.to));
            }
            const c = checkProducer(g.per, buckets, kw, range.to);
            g.per = c.series;
            produced.bad += c.bad;
            if (kw) produced.devices.set(dev, [...(produced.devices.get(dev) || []), g.per]);
          }
        }
        if (got.length) series[role] = sumSeries(got.map((g) => g.per));
      });
      const producers = [...produced.devices].map(([dev, list]) => {
        const device = (ctx.raw?.devices || []).find((d) => String(d.id) === dev);
        const kpi = producerKpi({ series: sumSeries(list), buckets, rated: rated.get(dev), now: range.to, hourly: range.hourly });
        return { id: dev, name: device ? devName(device) : `Enhet ${dev}`, rated: rated.get(dev), kpi };
      });
      let prices = null;
      const pu = priceUnit(unitOf(spot));
      const topic = normTopic(spot?.meta?.topic_read);
      if (range.hourly && topic && (series.bought || series.sold)) {
        const d = await loadBuckets(iid, client, topic, range.from, range.to, 'avg', '1h');
        prices = pricesPer(buckets, d.points, pu.factor);
      }
      return { key, range, buckets, series, prices, currency: pu.currency, produced, producers };
    };
    load()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr(e.status === 403 ? 'Saknar behörighet till loggen' : e.message));
    return () => {
      alive = false;
    };
  }, [iid, key, tick, ctx.dataVersion, ctx.inst?.client_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const any = Object.values(counters).some((l) => l.length);
  if (!any) return <div className="muted small">Inga mätarställningar har en roll för nyckeltalen (dashboard.energy = bought, sold, produced, charged eller discharged). Öppna widgetens inställningar och välj funktioner.</div>;

  const shown = data?.key === key ? data : null;
  const k = shown ? computeKpi({ series: shown.series, buckets: shown.buckets, hourly: shown.range.hourly, prices: shown.prices, battery, soc }) : null;
  const cur = shown?.currency || 'kr';
  const has = (r) => counters[r].length > 0;
  const hourlyNote = 'Visas för dag, vecka och månad.';
  const e = k?.energy;
  const m = k?.money;
  const b = k?.battery;
  const prod = shown?.produced;
  const unitText = shown?.range.hourly ? 'h' : 'dygn';
  const prodNote = prod && [prod.missing > 0 ? `Effekten saknar data för ${prod.missing} ${unitText}.` : '', prod.bad > 0 ? `${prod.bad} ${unitText} med orimlig effekt (utanför märkeffekten) räknas inte med.` : ''].filter(Boolean).join(' ');

  return (
    <div className="w-kpi">
      <div className="kpi-top">
        <span className="range-pick" role="group" aria-label="Period">
          {KPI_PERIODS.map(([id, label]) => (
            <button key={id} type="button" className={period === id ? 'on' : ''} aria-pressed={period === id} onClick={() => setPeriod(id)}>
              {label}
            </button>
          ))}
        </span>
        {err ? <span className="small muted">{err}</span> : !k && <span className="small muted">Hämtar…</span>}
      </div>
      {k && (
        <div className="kpi-groups">
          <Group title="Energi" note={prodNote}>
            {has('bought') && <Row label="Köpt" value={formatEnergy(e.bought)} />}
            {has('sold') && <Row label="Sålt" value={formatEnergy(e.sold)} />}
            {has('produced') && <Row label="Producerat" value={formatEnergy(e.produced)} sub={prod?.estimated ? 'uppskattat från effekt' : ''} />}
            {e.load !== null && <Row label="Förbrukning" value={formatEnergy(e.load)} sub="beräknad" />}
            {e.selfSufficiency !== null && <Row label="Självförsörjning" value={formatShare(e.selfSufficiency)} sub="egen produktion av förbrukningen" />}
            {e.selfUse !== null && <Row label="Egenanvändning" value={formatShare(e.selfUse)} sub="ej såld av produktionen" />}
          </Group>
          {shown.producers.length > 0 && (
            <Group title="Producenter" note="Kapacitetsfaktor: energin jämfört med märkeffekten under timmarna med data.">
              {shown.producers.map((p) => (
                <Row
                  key={p.id}
                  label={p.name}
                  value={p.kpi ? formatEnergy(p.kpi.energy) : '-'}
                  sub={
                    p.kpi
                      ? [`kapacitetsfaktor ${formatShare(p.kpi.factor)} av ${formatKw(p.rated)}`, p.kpi.peak ? `högsta timme ${formatKw(p.kpi.peak.kw)} (${formatShare(p.kpi.peakShare)})` : ''].filter(Boolean).join(', ')
                      : `${formatKw(p.rated)}, inga värden`
                  }
                />
              ))}
            </Group>
          )}
          {(has('bought') || has('sold')) && (
            <Group title="Effekttoppar" note={!k.peaks ? hourlyNote : 'Medeleffekt per timme.'}>
              {k.peaks && has('bought') && <Row label="Högsta timme köpt" value={formatKw(k.peaks.bought?.kw)} sub={k.peaks.bought ? formatHour(k.peaks.bought.at) : ''} />}
              {k.peaks && has('bought') && k.peaks.top3?.hours.length > 1 && <Row label={`Snitt ${k.peaks.top3.hours.length} högsta`} value={formatKw(k.peaks.top3.kw)} sub="olika dagar" />}
              {k.peaks && has('sold') && <Row label="Högsta timme såld" value={formatKw(k.peaks.sold?.kw)} sub={k.peaks.sold ? formatHour(k.peaks.sold.at) : ''} />}
            </Group>
          )}
          {spot && (has('bought') || has('sold')) && (
            <Group
              title="Spotpris"
              note={!shown.range.hourly ? hourlyNote : !m ? 'Inga spotpriser för perioden.' : `Spotpris per timme, utan avgifter, skatt och moms.${m.missing > 0.02 ? ` ${formatShare(m.missing)} av energin saknar pris.` : ''}`}
            >
              {m && has('bought') && <Row label="Kostnad köpt" value={formatMoney(m.cost, cur)} sub={m.avgBought !== null ? `snitt ${formatUnitPrice(m.avgBought, cur)}` : ''} />}
              {m && has('sold') && <Row label="Intäkt sålt" value={formatMoney(m.income, cur)} sub={m.avgSold !== null ? `snitt ${formatUnitPrice(m.avgSold, cur)}` : ''} />}
              {m && has('bought') && has('sold') && <Row label="Netto" value={formatMoney(m.net, cur)} tone={m.net >= 0 ? 'good' : ''} />}
              {m && <Row label="Periodens snittpris" value={formatUnitPrice(m.meanPrice, cur)} />}
              {m && m.batteryValue !== null && <Row label="Batteriets värde" value={formatMoney(m.batteryValue, cur)} sub="urladdat minus laddat, till spotpris" />}
            </Group>
          )}
          {b && (
            <Group title="Batteri" note={!battery ? 'Lägg in battery.capacity_kwh på batteriets enhet för cykler och energi.' : `${formatEnergy(battery.capacity)}, ${Math.round(battery.min)}-${Math.round(battery.max)} %${battery.power ? `, ${formatKw(battery.power)}` : ''}.`}>
              {has('charged') && <Row label="Laddat" value={formatEnergy(b.charged)} />}
              {has('discharged') && <Row label="Urladdat" value={formatEnergy(b.discharged)} />}
              {b.cycles !== null && <Row label="Cykler" value={formatCycles(b.cycles)} sub="urladdat / användbar kapacitet" />}
              {b.ratio !== null && <Row label="Urladdat / laddat" value={formatShare(b.ratio)} sub="kvot för perioden, påverkas av laddnivån" />}
              {b.net !== null && (Math.abs(b.net) < 0.05 ? <Row label="Netto" value={formatEnergy(0)} sub="lika mycket laddat som urladdat" /> : b.net > 0 ? <Row label="Netto ur batteriet" value={formatEnergy(b.net)} sub="mer urladdat än laddat" /> : <Row label="Netto in i batteriet" value={formatEnergy(-b.net)} sub="mer laddat än urladdat" />)}
              {b.energyNow !== null && <Row label="Energi nu" value={formatEnergy(b.energyNow)} sub={`användbart ${formatEnergy(b.usableNow)}`} />}
              {b.peakKw !== null && <Row label="Högsta timeffekt" value={formatKw(b.peakKw)} sub={b.peakShare !== null ? `${formatShare(b.peakShare)} av ${formatKw(b.power)}` : ''} />}
            </Group>
          )}
        </div>
      )}
    </div>
  );
}
