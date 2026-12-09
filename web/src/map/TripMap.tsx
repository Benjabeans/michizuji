import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type JSX } from 'react';
import { AttributionControl, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import './map.css';
import {
  FIT_MAX_ZOOM,
  boundsOfStops,
  fitPadding,
  googleMapsUrl,
  isOnScreen,
  isValidLngLat,
  needsReveal,
  placeTooltip,
  planFit,
  resolvePadding,
  revealOffset,
  stopsToFit,
} from './geometry.ts';
import { PinLayer } from './pins.ts';
import { RouteLayer } from './RouteLayer.ts';
import { LOCAL_IDEOGRAPH_FONTS, buildMapStyle, paletteFor } from './style.ts';
import type { MapStop, TripMapProps } from './types.ts';

export type { MapLine, MapStop, PinState, TripMapProps } from './types.ts';

// The worker ships as its own file. Bundlers move it, so tell MapLibre where it ended up.
setWorkerUrl(workerUrl);

/** Half the selected pin's size (26px), for keeping the tooltip off the pin. */
const SELECTED_PIN_HALF = 13;
/** A press on a block's "+N" frames its stops this close at most, and zooms in at least a step when framing them would not. */
const OPEN_MAX_ZOOM = 18;
const OPEN_ZOOM_STEP = 1.5;
/** Where the map looks before the first fit when there are no stops and no fallback: Japan. */
const DEFAULT_CENTER: [number, number] = [137.5, 37.5];
const DEFAULT_ZOOM = 4.6;
const REVEAL_MS = 450;
/** A right-click this many px off a pin is still taken for the pin. */
const MENU_SLOP = 6;
const FIT_MAX_MS = 2200;

const noop = () => {};

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

/**
 * The trip's 2D map. The MapLibre map is created once; props are applied to it in place. Pins are
 * HTML buttons, joined into blocks where they would overlap; the day's lines are drawn on a canvas
 * over the map; the selected stop gets a dark tooltip.
 */
export function TripMap(props: TripMapProps): JSX.Element {
  const { stops, lines, lifted, selectedId, fitKey, focus, theme, className } = props;
  const pad = resolvePadding(props.padding);

  const canvasRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  // The stops that share a pin with the selected one (stops with one number, joined into one pin).
  const [together, setTogether] = useState<readonly string[]>([]);
  const tipId = useId();

  // Latest props, for MapLibre event handlers that outlive any one render.
  const latest = useRef(props);
  // Bookkeeping that must not cause renders.
  const pinsRef = useRef<PinLayer | null>(null);
  const routesRef = useRef<RouteLayer | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const tipSizeRef = useRef({ w: 0, h: 0 });
  const appliedThemeRef = useRef(theme);
  const commitRef = useRef(0);
  const fitCommitRef = useRef(-1);
  const fittedMapRef = useRef<MapLibreMap | null>(null);
  const revealRef = useRef<{ map: MapLibreMap | null; id: string | null; left: number }>({ map: null, id: null, left: 0 });
  const layoutTipRef = useRef<() => void>(noop);
  const readTogetherRef = useRef<() => void>(noop);
  const fitAllRef = useRef<(animate: boolean) => void>(noop);
  const applyThemeRef = useRef<() => void>(noop);

  useLayoutEffect(() => {
    latest.current = props;
    commitRef.current += 1;
  });

  const selected: MapStop | undefined =
    selectedId === null ? undefined : stops.find((s) => s.id === selectedId && isValidLngLat(s.lng, s.lat));
  const hasTip = selected !== undefined && !props.noTip;

  // ---- Create the map once (twice under StrictMode, with a full teardown in between).
  useEffect(() => {
    const container = canvasRef.current;
    if (!container) return;
    const p = latest.current;
    const start = boundsOfStops(stopsToFit(p.stops)) ?? p.fallbackBounds ?? null;
    let m: MapLibreMap;
    try {
      m = new MapLibreMap({
        container,
        style: buildMapStyle(p.theme),
        center: start ? [(start[0][0] + start[1][0]) / 2, (start[0][1] + start[1][1]) / 2] : DEFAULT_CENTER,
        zoom: start ? 11 : DEFAULT_ZOOM,
        attributionControl: false,
        maplibreLogo: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        maxPitch: 0,
        trackResize: false, // the ResizeObserver below resizes without MapLibre's 50 ms throttle
        localIdeographFontFamily: LOCAL_IDEOGRAPH_FONTS,
        fadeDuration: prefersReducedMotion() ? 0 : 150,
      });
    } catch (err) {
      console.error('TripMap: the map could not start', err);
      setFailure('The map could not start. WebGL may be turned off in this browser; turn it on or try another browser.');
      return;
    }
    appliedThemeRef.current = p.theme;
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    // Bottom-right, stacked: attribution in the corner, zoom buttons above it.
    m.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    m.addControl(new NavigationControl({ showCompass: false, visualizePitch: false }), 'bottom-right');

    // The trip's lines go in before the pins, so the pins sit over them.
    routesRef.current = new RouteLayer(m);
    routesRef.current.sync(p.lines, paletteFor(p.theme), p.lifted ?? null);
    pinsRef.current = new PinLayer(m, {
      onPick: (id) => latest.current.onSelect(id),
      onEscape: () => latest.current.onSelect(null),
      onCarry: (id, press, pin) => latest.current.onPinCarry?.(id, press, pin) ?? false,
      onMenu: (ids, at, pin, keys) => {
        const q = latest.current;
        const stop = q.stops.find((s) => s.id === ids[0]);
        if (!q.onMenu || !stop) return false;
        q.onMenu({ spot: { kind: 'pins', ids, lng: stop.lng, lat: stop.lat }, x: at.x, y: at.y, from: pin, keys });
        return true;
      },
      // A block's "+N": frame its stops, so they come apart. When they are already framed
      // (they sit almost on one spot), go closer instead.
      onOpen: (ids) => {
        const q = latest.current;
        const bounds = boundsOfStops(q.stops.filter((s) => ids.includes(s.id)));
        if (!bounds) return;
        const view = sizeRef.current;
        const animate = !prefersReducedMotion();
        const padding = fitPadding(resolvePadding(q.padding), view);
        const cam = m.cameraForBounds(bounds, { padding, maxZoom: OPEN_MAX_ZOOM });
        if (cam?.zoom !== undefined && cam.zoom >= m.getZoom() + 0.5) {
          m.fitBounds(bounds, { animate, maxDuration: FIT_MAX_MS, padding, maxZoom: OPEN_MAX_ZOOM });
        } else {
          const center: [number, number] = [(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2];
          m.easeTo({ center, zoom: Math.min(m.getZoom() + OPEN_ZOOM_STEP, m.getMaxZoom()), animate, duration: REVEAL_MS });
        }
      },
      // Pins joined or came apart: the tooltip sits beside a different mark now.
      onArrange: () => {
        readTogetherRef.current();
        layoutTipRef.current();
      },
    });
    readTogetherRef.current = () => {
      const ids = pinsRef.current?.together(latest.current.selectedId) ?? [];
      setTogether((was) => (was.length === ids.length && was.every((id, i) => id === ids[i]) ? was : ids));
    };

    let pendingFit = false;
    sizeRef.current = { width: container.clientWidth, height: container.clientHeight };

    // Tooltip placement runs on every camera move: it reads refs and writes one transform.
    layoutTipRef.current = () => {
      const el = tipRef.current;
      if (!el) return;
      const q = latest.current;
      const stop = q.selectedId === null ? undefined : q.stops.find((s) => s.id === q.selectedId);
      if (!stop || !isValidLngLat(stop.lng, stop.lat)) return;
      const view = sizeRef.current;
      // Beside the stop's mark, which is the stop's own pin or the block it has been joined into.
      const frame = pinsRef.current?.frame(stop.id);
      const pt = m.project(frame ? [frame.lng, frame.lat] : [stop.lng, stop.lat]);
      if (view.width === 0 || !isOnScreen(pt, view, 2)) {
        if (el.dataset.side !== 'none') el.dataset.side = 'none';
        return;
      }
      const place = placeTooltip({
        anchor: pt,
        pinHalf: frame?.halfW ?? SELECTED_PIN_HALF,
        pinHalfY: frame?.halfH ?? SELECTED_PIN_HALF,
        tip: tipSizeRef.current,
        view,
        pad: resolvePadding(q.padding),
      });
      el.style.transform = `translate(${place.x}px, ${place.y}px)`;
      if (el.dataset.side !== place.side) el.dataset.side = place.side;
    };

    fitAllRef.current = (animate) => {
      const view = sizeRef.current;
      if (view.width < 2 || view.height < 2) {
        pendingFit = true; // the container has no size yet; fit once it does
        return;
      }
      pendingFit = false;
      const q = latest.current;
      const plan = planFit(stopsToFit(q.stops), q.fallbackBounds);
      if (plan.kind === 'none') return;
      const hp = resolvePadding(q.padding);
      const anim = { animate, maxDuration: FIT_MAX_MS };
      if (plan.kind === 'center') {
        m.flyTo({
          ...anim,
          center: plan.center,
          zoom: plan.zoom,
          offset: [(hp.left - hp.right) / 2, (hp.top - hp.bottom) / 2],
        });
      } else {
        m.fitBounds(plan.bounds, { ...anim, padding: fitPadding(hp, view), maxZoom: FIT_MAX_ZOOM });
      }
    };

    // Theme swaps diff the style in place. A diff needs the first style to have finished loading,
    // so a theme change that arrives earlier waits for it.
    let styleReady = false;
    applyThemeRef.current = () => {
      if (!styleReady) return;
      const q = latest.current;
      if (appliedThemeRef.current === q.theme) return;
      appliedThemeRef.current = q.theme;
      m.setStyle(buildMapStyle(q.theme), { diff: true });
    };
    m.once('style.load', () => {
      styleReady = true;
      applyThemeRef.current();
    });

    // Map data that can't be fetched leaves a blank map with working pins. Say so, and take the
    // message back once tiles arrive. With a listener here MapLibre no longer logs these itself.
    let tilesSeen = false;
    m.on('error', (e) => {
      if (tilesSeen) return;
      console.warn('TripMap: map data could not be loaded', e.error);
      setFailure('The map could not be loaded. Check the connection. Pins and the route still show.');
    });
    m.on('sourcedata', (e) => {
      if (tilesSeen || !e.tile) return;
      tilesSeen = true;
      setFailure(null);
    });
    // A stretch's lines can be pointed at and pressed, where the map was given something to do
    // with that. A pin over a line is the pin's.
    const stretchAt = (e: { point: { x: number; y: number }; originalEvent: Event }): string | null => {
      // Not while the map is being dragged or is still gliding: the lines are moving under the pointer.
      if ((!latest.current.onRoutePress && !latest.current.onRouteHover) || m.isMoving()) return null;
      const target = e.originalEvent.target;
      if (target instanceof Element && target.closest('.trip-map__mark')) return null;
      return routesRef.current?.hit(e.point.x, e.point.y) ?? null;
    };
    let pointed: string | null = null;
    const point = (stretch: string | null) => {
      if (stretch === pointed) return;
      pointed = stretch;
      m.getCanvas().style.cursor = stretch && latest.current.onRoutePress ? 'pointer' : '';
      latest.current.onRouteHover?.(stretch);
    };
    m.on('mousemove', (e) => point(stretchAt(e)));
    m.on('mouseout', () => point(null));
    m.on('movestart', () => point(null));
    m.on('click', (e) => {
      const target = e.originalEvent.target;
      if (target instanceof Element && target.closest('.trip-map__mark')) return;
      const stretch = latest.current.onRoutePress ? stretchAt(e) : null;
      if (stretch) {
        latest.current.onRoutePress?.(stretch);
        return;
      }
      latest.current.onSelect(null);
      // A world copy left or right of the first is the same spot: its longitude is brought back to -180..180.
      const { lng, lat } = e.lngLat.wrap();
      latest.current.onMapClick?.({ lng, lat });
    });
    // A right-click, where the map was given something to do with it (MapLibre then keeps the
    // browser's own menu off the map). On a pin it is the pin's, and the pin says so itself;
    // a few px off one it is still taken for the pin. On a stretch's line it is the stretch's.
    // Anywhere else it is that spot on the map.
    if (p.onMenu) {
      m.on('contextmenu', (e) => {
        const q = latest.current;
        if (!q.onMenu) return;
        const { clientX: x, clientY: y } = e.originalEvent;
        const near = pinsRef.current?.near(x, y, MENU_SLOP) ?? null;
        const stop = near ? q.stops.find((s) => s.id === near.ids[0]) : undefined;
        if (near && stop) {
          q.onMenu({ spot: { kind: 'pins', ids: near.ids, lng: stop.lng, lat: stop.lat }, x, y, from: near.pin, keys: false });
          return;
        }
        // Not while the map is still gliding: the lines are moving under the pointer.
        const stretch = m.isMoving() ? null : (routesRef.current?.hit(e.point.x, e.point.y) ?? null);
        const { lng, lat } = e.lngLat.wrap();
        q.onMenu({ spot: stretch ? { kind: 'route', stretch, lng, lat } : { kind: 'map', lng, lat }, x, y, from: null, keys: false });
      });
    }
    m.on('move', () => layoutTipRef.current());
    m.on('resize', () => layoutTipRef.current());

    const ro = new ResizeObserver(() => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === sizeRef.current.width && height === sizeRef.current.height) return;
      sizeRef.current = { width, height };
      if (width === 0 || height === 0) return;
      // Resize and repaint in the same frame, so dragging a divider never shows a stretched canvas.
      m.resize();
      m.redraw();
      if (pendingFit) fitAllRef.current(false);
    });
    ro.observe(container);

    setMap(m);
    return () => {
      ro.disconnect();
      layoutTipRef.current = noop;
      readTogetherRef.current = noop;
      fitAllRef.current = noop;
      applyThemeRef.current = noop;
      pinsRef.current?.destroy();
      pinsRef.current = null;
      routesRef.current?.destroy();
      routesRef.current = null;
      m.remove();
    };
  }, []);

  // ---- Pins: diff by id. A layout effect, so pin, selection and tooltip change in the same frame.
  useLayoutEffect(() => {
    if (!map) return;
    pinsRef.current?.sync(stops, selectedId, hasTip ? tipId : null);
  }, [map, stops, selectedId, hasTip, tipId]);

  // ---- Tooltip: measure when its content changes, then place it.
  // One of several stops in one pin: which of them this is, since the pin cannot say.
  const turn = selected ? together.indexOf(selected.id) : -1;
  const shared = turn >= 0 ? `${turn + 1} of ${together.length} in this pin. Press it again for the next.` : '';
  const tipKey = selected ? `${selected.id}\u0000${selected.title}\u0000${selected.detail ?? ''}\u0000${shared}` : '';
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!map || !el) return;
    tipSizeRef.current = { w: el.offsetWidth, h: el.offsetHeight };
    layoutTipRef.current();
  }, [map, tipKey, selected?.lat, selected?.lng, pad.top, pad.right, pad.bottom, pad.left]);

  // Web fonts can arrive after the first measure and change the tooltip's size.
  useEffect(() => {
    if (!tipKey || typeof document === 'undefined' || !document.fonts) return;
    let live = true;
    void document.fonts.ready.then(() => {
      const el = tipRef.current;
      if (!live || !el) return;
      tipSizeRef.current = { w: el.offsetWidth, h: el.offsetHeight };
      layoutTipRef.current();
    });
    return () => {
      live = false;
    };
  }, [tipKey]);

  // ---- Lines: drawn over the map, in the theme's colours. A layout effect, so they change in
  // the same frame as the pins.
  useLayoutEffect(() => {
    if (map) routesRef.current?.sync(lines, paletteFor(theme), lifted ?? null);
  }, [map, lines, theme, lifted]);

  // ---- The spot a menu was opened on, marked for as long as the host says. A picture only.
  const spotLng = props.spot?.lng;
  const spotLat = props.spot?.lat;
  useEffect(() => {
    if (!map || spotLng === undefined || spotLat === undefined || !isValidLngLat(spotLng, spotLat)) return;
    const el = document.createElement('div');
    el.className = 'trip-map__spot';
    el.setAttribute('aria-hidden', 'true');
    const marker = new Marker({ element: el, anchor: 'center' }).setLngLat([spotLng, spotLat]).addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, spotLng, spotLat]);

  // ---- Theme: swap the style by diff. Markers are HTML and the camera is not part of the style.
  useEffect(() => {
    if (map) applyThemeRef.current();
  }, [map, theme]);

  // ---- Camera: fit on a new fitKey, and once (without animation) when the map is created.
  useEffect(() => {
    if (!map) return;
    const first = fittedMapRef.current !== map;
    fittedMapRef.current = map;
    fitCommitRef.current = commitRef.current;
    fitAllRef.current(!first && !prefersReducedMotion());
  }, [map, fitKey]);

  // ---- Camera: frame what the host points at (a route being looked at), each time it names something new.
  const focusKey = focus?.key ?? null;
  const focusedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!map || focusKey === focusedRef.current) return;
    focusedRef.current = focusKey;
    const target = latest.current.focus;
    const view = sizeRef.current;
    if (!target || view.width < 2 || view.height < 2) return;
    const [[w, s], [e, n]] = target.bounds;
    if (!isValidLngLat(w, s) || !isValidLngLat(e, n)) return;
    fitCommitRef.current = commitRef.current; // the selected pin is inside what is being framed
    map.fitBounds(target.bounds, {
      animate: !prefersReducedMotion(),
      maxDuration: FIT_MAX_MS,
      padding: fitPadding(resolvePadding(latest.current.padding), view),
      maxZoom: FIT_MAX_ZOOM,
    });
  }, [map, focusKey]);

  // ---- Camera: bring a newly selected pin into view when it is off screen or near an edge, and
  // the selected pin again when something comes to float over more of the map's left (a menu).
  useEffect(() => {
    if (!map) return;
    const prev = revealRef.current;
    revealRef.current = { map, id: selectedId, left: pad.left };
    if (prev.map !== map || selectedId === null) return;
    if (prev.id === selectedId && pad.left <= prev.left) return;
    if (fitCommitRef.current === commitRef.current) return; // a fit in this same update frames every stop
    const p = latest.current;
    const stop = p.stops.find((s) => s.id === selectedId);
    if (!stop || !isValidLngLat(stop.lng, stop.lat)) return;
    const view = sizeRef.current;
    if (view.width < 2 || view.height < 2) return;
    const hp = resolvePadding(p.padding);
    const pt = map.project([stop.lng, stop.lat]);
    if (!needsReveal(pt, view, hp)) return;
    const reduced = prefersReducedMotion();
    map.panBy(revealOffset(pt, view, hp), { animate: !reduced, duration: reduced ? 0 : REVEAL_MS });
  }, [map, selectedId, pad.left]);

  const rootStyle = {
    '--tm-pad-top': `${pad.top}px`,
    '--tm-pad-right': `${pad.right}px`,
    '--tm-pad-bottom': `${pad.bottom}px`,
    '--tm-pad-left': `${pad.left}px`,
  } as CSSProperties;

  return (
    <div className={className ? `trip-map ${className}` : 'trip-map'} data-theme={theme} style={rootStyle}>
      <div ref={canvasRef} className="trip-map__canvas" />
      {selected && hasTip ? (
        <div
          ref={tipRef}
          id={tipId}
          className="trip-map__tip"
          role="group"
          aria-label={selected.title}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              latest.current.onSelect(null);
            }
          }}
        >
          <div className="trip-map__tip-title">{selected.title}</div>
          {selected.detail ? <div className="trip-map__tip-detail">{selected.detail}</div> : null}
          {shared ? <div className="trip-map__tip-detail trip-map__tip-shared">{shared}</div> : null}
          <a className="trip-map__tip-link" href={googleMapsUrl(selected.lat, selected.lng)} target="_blank" rel="noopener">
            Open in Google Maps
          </a>
        </div>
      ) : null}
      {failure ? (
        <div className="trip-map__error" role="alert">
          {failure}
        </div>
      ) : null}
    </div>
  );
}
