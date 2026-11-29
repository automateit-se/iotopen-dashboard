// Copying a widget, and swiping between pages.
//
// Copy: a widget that only lives in the layout file (text, image, link button, MQTT) is duplicated under a new key
// right after the original. A widget that belongs to a function or device is copied to another one (or the same, as
// an extra widget): its type, size and look go along, its name and its function-specific settings (topics, states)
// do not. A timeline or a graph with several lines is copied as its settings: each function can only be in one, so
// the copy starts without functions.

import { OBJ_META } from './dashboard.js';

/** Metadata keys that describe how a widget looks and behaves, not which function it is: copied to the target. */
export const COPY_META = ['color', 'icon', 'press', 'release', 'press_msg', 'release_msg', 'press_delay', 'release_delay', 'on_msg', 'off_msg'];
// (dashboard.limits stays: it is the function's status, not the widget's look; it is spread with Sprid till)

/** Layout keys that are not the widget's settings (position and identity): left out of a copy's layout (its own colour stays). */
const NOT_SETTINGS = new Set(['order', 'page', 'type', 'ref', 'more', 'series', 'label', 'icon', 'suggested']);

/**
 * What a copy of a function or device widget starts from: { seed: meta values for the editor, layout: settings }.
 * `w` is the widget as built for the page (its own colour and icon also for an extra widget).
 */
export function copySeed(w) {
  const meta = w.baseObj?.meta || w.obj?.meta || {};
  const seed = {};
  for (const k of COPY_META) {
    const key = OBJ_META[k] || k;
    if (meta[key] !== undefined && meta[key] !== '') seed[key] = meta[key];
  }
  // the colour and icon the widget actually shows (an extra widget has its own in the layout file)
  if (w.color) seed[OBJ_META.color || 'color'] = w.color;
  if (w.icon) seed[OBJ_META.icon || 'icon'] = w.icon;
  const layout = Object.fromEntries(Object.entries(w.layout || {}).filter(([k]) => !NOT_SETTINGS.has(k)));
  // a target that already has widgets keeps the colour per widget in the layout file instead
  if (w.color) layout.color = w.color;
  return { seed, layout };
}

/**
 * The layout with a duplicate of `srcKey` under `newKey`, placed right after the original (orders are renumbered
 * from the widgets' current visual order `keys`). A label gets "(kopia)" so the copy can be told apart.
 */
export function duplicateEntry(layout, keys, srcKey, newKey) {
  const all = { ...(layout.widgets || {}) };
  const order = [...keys];
  const at = order.indexOf(srcKey);
  order.splice(at < 0 ? order.length : at + 1, 0, newKey);
  const src = all[srcKey] || {};
  all[newKey] = { ...src, ...(String(src.label || '').trim() ? { label: `${String(src.label).trim()} (kopia)` } : {}) };
  order.forEach((k, i) => (all[k] = { ...(all[k] || {}), order: i }));
  return { ...layout, widgets: all };
}

/** A free name for a copy: "Temperaturer (kopia)", "Temperaturer (kopia 2)" … */
export function copyName(name, taken = []) {
  const base = `${String(name || '').trim()} (kopia)`;
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${String(name).trim()} (kopia ${n})`)) return `${String(name).trim()} (kopia ${n})`;
}

// ---- swiping between pages -----------------------------------------------------------------------------------

/** Where a swipe may start: not on anything that uses the drag itself (controls, sliders, graphs, maps, the dial), nor in a dialog. */
export const NO_SWIPE = 'button, a, input, select, textarea, label, [role="slider"], [draggable="true"], .zoom-surface, .tracker, .thermo-dial, [role="dialog"], .no-swipe';

/**
 * -1 = to the previous page (swiped right), 1 = to the next (swiped left), 0 = not a page swipe: too short, too
 * slow, or more up-and-down than sideways (scrolling the page).
 */
export function swipeDirection(start, end, { min = 60, ratio = 2, maxMs = 800 } = {}) {
  if (!start || !end) return 0;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (end.t - start.t > maxMs || Math.abs(dx) < min || Math.abs(dx) < ratio * Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}

/** The page `step` pages away from `current` in `pages` (no wrap-around), or null at either end. */
export function pageAfter(pages, current, step) {
  const i = pages.findIndex((p) => p.id === current);
  const next = pages[i + step];
  return i < 0 || !next ? null : next.id;
}
