// Rain and the surfaces it lands on. The streaks (streaks.ts) run in a
// worker where possible, in front of the lightning. The particles that
// land on the page live here, alongside snow and ice, so their edges track
// the DOM through scrolls, pans, flips and page transitions.

import type { Air, Surface } from "./falling";
import { gpuQuality, startGpu, type Quality } from "./gpu";
import { createIce } from "./ice";
import { scene, type Scene } from "./index";
import { createLightning, flash, type Sky } from "./lightning";
import { createSettledLayer, MARGIN } from "./settled";
import { createSnow } from "./snow";
import { createStreaks, type Hit, type RainFrame } from "./streaks";

// Anything that reads as a solid panel the rain can land on: tiles first
// of all (a date tile on the blog list is one too).
const SURFACES =
	".tile, .background-container, .blog-date, .blog-year, .rain-surface";

interface Panel extends Surface {
	id: number;
	flipper: Element | null;
	back: boolean;
}

const PLENTY: Record<Quality, number> = { low: 0.5, medium: 0.75, high: 1 };
const WIND_PER_KMH = 1 / 110; // slant (horizontal px per vertical px) per km/h of wind
const MAX_SLANT = 0.7;
const WIND_RANGE = 0.07; // ± slant from the mouse's x position
const WIND_EASE = 2; // per second, how quickly the slant follows the mouse
// splash droplets alive at once; only a memory backstop, normal rain
// stays well under it
const MAX_PARTICLES = 1500;
// how much brighter the rain gets in a flash of lightning, at its height
const RAIN_LIT = 2.2;

const SPLASH_SPEED = 0.09; // launch, viewport heights/s (+ up to 0.01)
const SPLASH_SPREAD = 0.9; // radians either side of straight up
const GRAVITY = 0.5; // viewport heights/s²
const SPLASH_ORPHAN_LIFE = 0.15; // s; what's left of one whose card went

// Rain doesn't need more than 60fps, and every rain frame also makes the
// browser recompute any backdrop-filter sitting over it (the top blur
// strip, the cards), so on 120Hz+ screens this halves that work too.
const FRAME_MS = 1000 / 60;
// Splashes are drawn in a handful of alpha buckets, one stroke/fill
// call each, instead of one call per drop with its own globalAlpha.
const ALPHA_STEPS = 4;
const SPLASH_MAX_ALPHA = 0.45; // 0.9 * ABSORB

interface Splash {
	x: number;
	y: number;
	vx: number;
	vy: number;
	floor: number; // the edge it splashed off; it comes to rest here
	size: number;
	life: number;
	maxLife: number;
	alpha: number;
	// the card it landed on, which it moves with; null once that's gone
	surface: Surface | null;
}

declare global {
	interface Window {
		__rainCleanup?: () => void;
	}
}

export function startRain() {
	window.__rainCleanup?.();

	const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
	startGpu();
	const canvas = document.createElement("canvas");
	canvas.className = "rain-canvas";
	canvas.setAttribute("aria-hidden", "true");
	// into the screen-fixed part of the page background (see .page-bg)
	(document.querySelector(".page-bg-fixed") ?? document.documentElement).appendChild(
		canvas
	);
	const ctx = canvas.getContext("2d")!;

	// the canvas runs past the viewport on every side (--bg-bleed-* in
	// style.css); everything here is in viewport coordinates, and the
	// canvas covers originX..originX + width, originY..originY + height
	let width = 0;
	let height = 0;
	let originX = 0;
	let originY = 0;
	let viewH = 0; // the actual window height, for speeds
	let color = "";
	let nextId = 0;
	const localStreaks = createStreaks();
	let worker: Worker | null = null;
	let streakCanvas: HTMLCanvasElement | null = null;
	let useWorker = typeof Worker === "function" && typeof canvas.transferControlToOffscreen === "function";
	let pan = 0;
	const splashes: Splash[] = [];
	const spare: Splash[] = []; // dead splash droplets, reused
	const splashBucket = new Uint8Array(MAX_PARTICLES);
	const visible: Panel[] = [];
	let surfaces: Panel[] = [];
	let surfacesDirty = true;
	let rafId: number | null = null;
	let lastDraw = 0; // for dt
	let frameClock = 0; // for the 60fps cap
	let lastScrollY = window.scrollY;
	const lightning = createLightning();
	// what lightning.draw() is told about the canvas; filled in by resize(),
	// and `view` (the part of it that's the window) each frame
	const sky: Sky = {
		x: 0,
		y: 0,
		w: 0,
		h: 0,
		dpr: 1,
		view: { x: 0, y: 0, w: 0, h: 0 },
	};
	let weather: Scene = scene();
	// how much rain there is right now: it follows the weather's amount over
	// a second or two, so a shower comes on and eases off rather than
	// switching
	let raining = weather.rain;
	const settled = createSettledLayer();
	const snow = createSnow();
	const ice = createIce();
	const air: Air = {
		x: 0,
		y: 0,
		w: 0,
		h: 0,
		viewH: 0,
		dt: 0,
		time: 0,
		wind: 0,
		panned: 0,
		surfaces: visible,
		busy: false,
		day: 0,
		plenty: PLENTY[gpuQuality()],
	};
	let seconds = 0;
	let cleared = false; // nothing falling, and the canvas wiped
	// the slant: the wind's, plus the mouse's lean
	let wind = 0.1;
	let lean = 0;
	// the panorama, if this page has one, and where it was last frame
	let pano: Element | null = null;
	let panoAt = 0;

	// The canvas's size and place, and then how much is falling in it.
	const resize = () => {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		// the canvas runs past the viewport (under Safari's toolbars, see
		// --bg-bleed), so size to it rather than to innerWidth/innerHeight
		const rect = canvas.getBoundingClientRect();
		width = rect.width || window.innerWidth;
		height = rect.height || window.innerHeight;
		originX = rect.left;
		originY = rect.top;
		viewH = window.innerHeight;
		const w = Math.round(width * dpr);
		const h = Math.round(height * dpr);
		if (canvas.width !== w) canvas.width = w;
		if (canvas.height !== h) canvas.height = h;
		ctx.setTransform(dpr, 0, 0, dpr, -originX * dpr, -originY * dpr);
		sky.x = originX;
		sky.y = originY;
		sky.w = width;
		sky.h = height;
		sky.dpr = dpr;
		// computed `color` resolves var()/calc() into an rgb() canvas accepts
		color = getComputedStyle(canvas).color;
		air.x = originX;
		air.y = originY;
		air.w = width;
		air.h = height;
		air.viewH = viewH;
	};

	// Cards come and go with route changes; re-query lazily on DOM changes,
	// but read their rects every frame since scrolling moves them.
	const observer = new MutationObserver(() => {
		surfacesDirty = true;
	});
	observer.observe(document.body, { childList: true, subtree: true });

	// A released bead, chip of ice or clump of powder no longer has a
	// floor. It can fall through the gap left by the turning face.
	const release = (p: Splash) => {
		p.surface = null;
		p.floor = Infinity;
		p.vx += (Math.random() - 0.5) * 105 + wind * 120;
		p.vy -= 12 + Math.random() * 46;
		p.life = p.maxLife = 0.43 + Math.random() * 0.46;
	};
	const scatter = (x: number, y: number, size: number) => {
		if (splashes.length >= MAX_PARTICLES) return;
		const p = spare.pop() ?? ({} as Splash);
		p.x = x;
		p.y = y;
		p.size = size;
		p.vx = p.vy = 0;
		p.alpha = SPLASH_MAX_ALPHA;
		release(p);
		splashes.push(p);
	};

	const updateSurfaces = () => {
		if (surfacesDirty) {
			surfacesDirty = false;
			// (the panorama comes and goes with the home page, too)
			const el = document.querySelector("[data-m-pano]");
			if (el !== pano) {
				pano = el;
				panoAt = el ? el.scrollLeft : 0;
			}
			settled.attach(pano);
			const prev = new Map(surfaces.map((s) => [s.el, s]));
			for (const s of surfaces) s.gone = true;
			surfaces = Array.from(document.querySelectorAll(SURFACES)).map((el) => {
				const s = prev.get(el) ?? {
					id: ++nextId,
					el,
					flipper: el.querySelector(":scope > .tile-flipper"),
					back: el.classList.contains("is-flipped"),
					turning: false,
					left: 0,
					right: 0,
					top: 0,
					bottom: 0,
					prevTop: NaN,
					prevLeft: NaN,
					gone: false,
					nested: !!el.parentElement?.closest(SURFACES),
				};
				s.gone = false;
				return s;
			});
		}
		for (const s of surfaces) {
			const r = s.el.getBoundingClientRect();
			const first = Number.isNaN(s.prevTop);
			s.prevTop = first ? r.top : s.top;
			s.prevLeft = first ? r.left : s.left;
			s.left = r.left;
			s.right = r.right;
			s.top = r.top;
			s.bottom = r.bottom;
			// Both live tiles and project tiles switch class at the start
			// of a Web Animation on the inner flipper. The outer rectangle
			// never moves. Follow the actual animation through reversals.
			if (s.flipper) {
				const back = s.el.classList.contains("is-flipped");
				if (!s.turning && (back !== s.back || (first && s.flipper.getAnimations().length))) {
					snow.shed(s, scatter);
					ice.shed(s, scatter);
					s.turning = true;
				}
				s.back = back;
				if (s.turning && !s.flipper.getAnimations().length) {
					s.turning = false;
					s.prevTop = s.top;
					s.prevLeft = s.left;
				}
			}
		}
	};

	// `amount` is the strength the card just took from the drop (0..ABSORB)
	const splash = (x: number, y: number, amount: number, surface: Surface) => {
		const n = Math.max(1, Math.round((2 + Math.random() * 2) * amount * 2));
		for (let i = 0; i < n && splashes.length < MAX_PARTICLES; i++) {
			const p = spare.pop() ?? ({} as Splash);
			const angle = (Math.random() * 2 - 1) * SPLASH_SPREAD;
			const speed = (SPLASH_SPEED + Math.random() * 0.01) * viewH;
			p.x = x;
			p.y = p.floor = y;
			p.vx = Math.sin(angle) * speed;
			p.vy = -Math.cos(angle) * speed;
			p.size = 1 + Math.random() * 1.2;
			p.life = p.maxLife = 1 + Math.random() * 0.8;
			p.alpha = 0.9 * amount;
			p.surface = surface;
			splashes.push(p);
		}
	};

	// Hits come back relative to the tile. It may have moved, turned
	// or gone away between the worker drawing a drop and us seeing it.
	const land = (hits: Hit[]) => {
		for (const hit of hits) {
			const s = visible.find((surface) => surface.id === hit.id);
			if (s && !s.turning && !s.gone && hit.offset <= s.right - s.left)
				splash(s.left + hit.offset, s.top, hit.amount, s);
		}
	};
	const stopWorker = () => {
		worker?.terminate();
		worker = null;
		streakCanvas?.remove();
		streakCanvas = null;
	};
	const fallback = () => {
		stopWorker();
		useWorker = false;
	};
	const startWorker = () => {
		try {
			streakCanvas = document.createElement("canvas");
			streakCanvas.className = "rain-canvas rain-streaks";
			streakCanvas.setAttribute("aria-hidden", "true");
			canvas.after(streakCanvas);
			const offscreen = streakCanvas.transferControlToOffscreen();
			worker = new Worker(new URL("./rainWorker.ts", import.meta.url), { type: "module" });
			worker.onmessage = ({ data }: MessageEvent<Hit[]>) => land(data);
			worker.onerror = fallback;
			worker.postMessage(offscreen, [offscreen]);
		} catch {
			fallback();
		}
	};

	const edges: RainFrame["edges"] = [];
	const streaks = (dt: number) => {
		if (!worker && useWorker) startWorker();
		let n = 0;
		for (const s of visible) {
			if (s.left > width + originX || s.right < originX) continue;
			const edge = edges[n++] ??= { id: 0, left: 0, right: 0, top: 0, bottom: 0, prevTop: 0 };
			edge.id = s.id;
			edge.left = s.left;
			edge.right = s.right;
			edge.top = s.top;
			edge.bottom = s.bottom;
			edge.prevTop = s.prevTop;
		}
		edges.length = n;
		const frame: RainFrame = {
			x: originX, y: originY, w: width, h: height, dpr: sky.dpr,
			amount: raining, plenty: air.plenty, drizzle: weather.drizzle,
			wind, pan, color, day: air.day, flash: flash.level,
			flashX: flash.x * viewH, flashY: flash.y * viewH, edges,
		};
		if (worker) worker.postMessage(frame);
		else land(localStreaks(ctx, frame, dt));
	};

	const tick = (now: number) => {
		rafId = requestAnimationFrame(tick);

		// 60fps cap. The carry keeps in-between refresh rates (90Hz etc.)
		// close to 60 instead of rounding down to every other frame.
		const since = now - frameClock;
		if (since < FRAME_MS - 2) return;
		frameClock = now - Math.min(Math.max(since - FRAME_MS, 0), FRAME_MS);
		const dt = Math.max(0, Math.min((now - lastDraw) / 1000, 0.05));
		lastDraw = now;

		// splashes whose card has gone ride along with the page as it scrolls
		const scrollDelta = window.scrollY - lastScrollY;
		lastScrollY = window.scrollY;

		if (raining !== weather.rain) {
			const left = weather.rain - raining;
			raining += Math.sign(left) * Math.min(Math.abs(left), dt * 1.1);
			if (!raining) stopWorker();
		}
		// the wind: somewhere between its steady speed and its gusts, which
		// come and go over a few seconds
		seconds += dt;
		const gusting =
			0.5 +
			0.5 * Math.sin(seconds * 0.43) * Math.sin(seconds * 0.171 + 1.9) +
			0.18 * Math.sin(seconds * 1.31);
		const blowing =
			Math.sign(weather.wind) *
			(Math.abs(weather.wind) +
				(weather.gust - Math.abs(weather.wind)) * Math.min(1, Math.max(0, gusting)));
		const slant =
			Math.max(-MAX_SLANT, Math.min(MAX_SLANT, blowing * WIND_PER_KMH)) + lean;
		wind += (slant - wind) * Math.min(1, dt * WIND_EASE);

		const bottom = originY + height; // of the canvas, in viewport coords

		// nothing coming down, nothing lying, no lightning due: leave the
		// canvas empty and the page alone
		const falling = raining > 0 || splashes.length > 0;
		if (!falling && !snow.active() && !ice.active() && weather.lightning <= 0 && lightning.level() === 0) {
			if (!cleared) {
				ctx.clearRect(originX, originY, width, height);
				settled.remove();
				surfacesDirty = true;
			}
			cleared = true;
			return;
		}
		cleared = false;

		updateSurfaces();

		// how far the panorama has panned since the last frame. Not a jump,
		// though (its place being restored on the way back to the page):
		// that's not movement to go along with.
		let panned = 0;
		if (pano) {
			const at = pano.scrollLeft;
			if (Math.abs(at - panoAt) < width) panned = at - panoAt;
			panoAt = at;
		}
		pan += panned;
		visible.length = 0;
		for (const s of surfaces) {
			if (!s.turning && s.bottom > originY - MARGIN && s.top < bottom + MARGIN && s.right > s.left) visible.push(s);
		}

		// update splashes and compact the survivors in place
		const gravity = GRAVITY * viewH;
		let alive = 0;
		for (const p of splashes) {
			p.life -= dt;
			const s = p.surface;
			if (s?.turning) {
				p.x += s.left - s.prevLeft;
				p.y += s.top - s.prevTop;
				p.alpha *= Math.max(0, p.life / p.maxLife);
				release(p);
			} else if (s && (s.gone || s.right <= s.left)) {
				// its card's gone (or hidden): don't leave droplets hanging
				// where it was, over whatever's there now (a new page's title)
				p.surface = null;
				if (p.life > SPLASH_ORPHAN_LIFE) {
					// fade out from where it is now
					p.alpha *= p.life / p.maxLife;
					p.life = p.maxLife = SPLASH_ORPHAN_LIFE;
				}
			}
			// the rest stick to their card, scrolling or not (layout shifts),
			// sideways too: the home page's tiles pan under the rain
			const shift = p.surface ? p.surface.top - p.surface.prevTop : p.floor === Infinity ? 0 : -scrollDelta;
			p.floor += shift;
			p.y += shift;
			if (p.surface) p.x += p.surface.left - p.surface.prevLeft;
			if (p.vx !== 0 || p.vy !== 0) {
				p.vy += gravity * (p.floor === Infinity ? 1.8 : 1) * dt;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				// back down on the edge: stop there and just fade out
				if (p.vy > 0 && p.y >= p.floor) {
					p.y = p.floor;
					p.vx = p.vy = 0;
				}
			}
			if (p.life > 0) splashes[alive++] = p;
			else spare.push(p);
		}
		splashes.length = alive;

		air.dt = dt;
		air.time = seconds;
		air.wind = blowing;
		air.panned = panned;
		air.day = weather.day;
		air.busy = document.documentElement.classList.contains("m-swapping");
		snow.step(air);
		ice.step(air);

		const grounded = settled.begin(width, height, sky.dpr);
		ctx.clearRect(originX, originY, width, height);

		// lightning first, so the rain falls in front of it; and while the
		// sky's lit, so is the rain. It keeps its bolts to the part of the
		// canvas that's on screen.
		const vv = window.visualViewport;
		const view = sky.view;
		view.x = Math.max(originX, vv ? vv.offsetLeft : 0);
		view.y = Math.max(originY, vv ? vv.offsetTop : 0);
		view.w =
			Math.min(originX + width, view.x + (vv ? vv.width : window.innerWidth)) - view.x;
		view.h =
			Math.min(bottom, view.y + (vv ? vv.height : window.innerHeight)) - view.y;
		lightning.draw(ctx, now, sky);
		const lit = 1 + RAIN_LIT * lightning.level();

		if (raining > 0) streaks(dt);
		grounded.fillStyle = ctx.fillStyle = color;

		// Splashes and snow shaken off the tiles.
		if (alive > 0) {
			for (let i = 0; i < alive; i++) {
				const p = splashes[i];
				const a = (p.alpha * p.life) / p.maxLife;
				splashBucket[i] = Math.min(
					ALPHA_STEPS - 1,
					Math.floor((a / SPLASH_MAX_ALPHA) * ALPHA_STEPS)
				);
			}
			for (let b = 0; b < ALPHA_STEPS; b++) {
				grounded.globalAlpha = ctx.globalAlpha = Math.min(
					1,
					((b + 0.5) / ALPHA_STEPS) * SPLASH_MAX_ALPHA * lit
				);
				ctx.beginPath();
				grounded.beginPath();
				for (let i = 0; i < alive; i++) {
					if (splashBucket[i] !== b) continue;
					const p = splashes[i];
					const r = p.size * 0.5;
					const target = p.surface ? grounded : ctx;
					target.moveTo(p.x + r, p.y - r);
					target.arc(p.x, p.y - r, r, 0, 2 * Math.PI);
				}
				ctx.fill();
				grounded.fill();
			}
		}
		grounded.globalAlpha = ctx.globalAlpha = 1;

		snow.draw(ctx, grounded, air);
		ice.draw(ctx, grounded, air);
	};

	const start = () => {
		if (rafId !== null || reduceMotion.matches) return;
		canvas.hidden = false;
		lastDraw = frameClock = performance.now();
		lastScrollY = window.scrollY;
		rafId = requestAnimationFrame(tick);
	};

	const stop = () => {
		if (rafId !== null) cancelAnimationFrame(rafId);
		rafId = null;
		spare.push(...splashes);
		splashes.length = 0;
		snow.clear();
		ice.clear();
		lightning.cancel();
		stopWorker();
		settled.remove();
		surfacesDirty = true;
		canvas.hidden = true;
	};

	const onMotionPref = () => (reduceMotion.matches ? stop() : start());

	// mouse x leans the rain a little either way; touch leaves it at rest
	const onPointerMove = (e: PointerEvent) => {
		if (e.pointerType !== "mouse" || !window.innerWidth) return;
		lean = (e.clientX / window.innerWidth - 0.5) * 2 * WIND_RANGE;
	};
	const onPointerLeave = () => {
		lean = 0;
	};

	// new weather: a different amount of everything
	const onWeather = () => {
		weather = scene();
		lightning.setRate(weather.lightning);
		snow.set(weather.snow, weather.wet);
		ice.set(weather.pellets, weather.hail, weather.glaze);
	};
	window.addEventListener("weatherchange", onWeather);
	// the machine's been sized up: as much rain (snow, ice) as it can take
	const onQuality = () => {
		air.plenty = PLENTY[gpuQuality()];
	};
	window.addEventListener("gpuquality", onQuality);

	resize();
	onWeather();
	window.addEventListener("resize", resize);
	// the canvas can change size without the window doing so (the side
	// rail bleed, see pageBg.ts); its own size is what matters anyway
	const sizeObserver = new ResizeObserver(() => resize());
	sizeObserver.observe(canvas);
	window.addEventListener("pointermove", onPointerMove, { passive: true });
	document.documentElement.addEventListener("mouseleave", onPointerLeave);
	reduceMotion.addEventListener("change", onMotionPref);
	onMotionPref();
	// a new accent retints the rain (src/lib/accent.ts); the colour is read
	// in resize(). It turns the photo behind as well, and the lightning has
	// a copy of that.
	const onAccent = () => {
		resize();
		lightning.retint();
	};
	window.addEventListener("accentchange", onAccent);

	window.__rainCleanup = () => {
		stop();
		observer.disconnect();
		sizeObserver.disconnect();
		window.removeEventListener("resize", resize);
		window.removeEventListener("accentchange", onAccent);
		window.removeEventListener("weatherchange", onWeather);
		window.removeEventListener("gpuquality", onQuality);
		window.removeEventListener("pointermove", onPointerMove);
		document.documentElement.removeEventListener("mouseleave", onPointerLeave);
		reduceMotion.removeEventListener("change", onMotionPref);
		canvas.remove();
		window.__rainCleanup = undefined;
	};
}
