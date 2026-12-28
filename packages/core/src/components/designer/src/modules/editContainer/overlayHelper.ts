export const MAX_TRANSITION_TRACK_MS = 2000;

export const LAYOUT_TRANSITION_PROPERTIES = new Set([
  'block-size',
  'border-bottom-width',
  'border-left-width',
  'border-right-width',
  'border-top-width',
  'bottom',
  'column-gap',
  'flex',
  'flex-basis',
  'flex-grow',
  'flex-shrink',
  'font-size',
  'gap',
  'grid-auto-columns',
  'grid-auto-rows',
  'grid-template-columns',
  'grid-template-rows',
  'height',
  'inline-size',
  'inset',
  'inset-block',
  'inset-block-end',
  'inset-block-start',
  'inset-inline',
  'inset-inline-end',
  'inset-inline-start',
  'left',
  'line-height',
  'margin',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'margin-top',
  'max-block-size',
  'max-height',
  'max-inline-size',
  'max-width',
  'min-block-size',
  'min-height',
  'min-inline-size',
  'min-width',
  'padding',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'padding-top',
  'right',
  'rotate',
  'row-gap',
  'scale',
  'top',
  'transform',
  'translate',
  'width',
  'zoom',
]);

const IGNORED_OVERLAY_SELECTOR =
  '.aigen-selected-widget, .aigen-hover-widget, .aigen-drop-indicator, .aigen-canvas-node-overlay';

export type ActiveLayoutTransitionMap = Map<EventTarget, Map<string, number>>;

export function isLayoutTransitionProperty(propertyName: string): boolean {
  return !propertyName || LAYOUT_TRANSITION_PROPERTIES.has(propertyName);
}

export function isIgnoredOverlayMutation(
  target: EventTarget | Node | null,
): boolean {
  if (!target || typeof Node === 'undefined' || !(target instanceof Node)) {
    return false;
  }
  const el =
    target instanceof Element ? target : (target.parentElement ?? null);
  if (!el) return false;
  return Boolean(el.closest(IGNORED_OVERLAY_SELECTOR));
}

export function escapeSelectorAttr(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`);
}

export function recordLayoutTransition(
  map: ActiveLayoutTransitionMap,
  target: EventTarget,
  propertyName: string,
  now = Date.now(),
): void {
  let props = map.get(target);
  if (!props) {
    props = new Map();
    map.set(target, props);
  }
  props.set(propertyName || '*', now);
}

export function deleteLayoutTransition(
  map: ActiveLayoutTransitionMap,
  target: EventTarget | null,
  propertyName: string,
): void {
  if (!target) return;
  const props = map.get(target);
  if (!props) return;
  props.delete(propertyName || '*');
  if (props.size === 0) {
    map.delete(target);
  }
}

export function pruneActiveLayoutTransitions(
  map: ActiveLayoutTransitionMap,
  now = Date.now(),
): void {
  for (const [target, props] of map) {
    if (target instanceof Node && !target.isConnected) {
      map.delete(target);
      continue;
    }
    for (const [prop, startedAt] of props) {
      if (now - startedAt >= MAX_TRANSITION_TRACK_MS) {
        props.delete(prop);
      }
    }
    if (props.size === 0) {
      map.delete(target);
    }
  }
}
