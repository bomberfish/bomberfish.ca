// The sky behind the page, when there's no rain to put the photo there
// for (src/lib/weather/index.ts says which): drawn, by a fragment shader, into a
// canvas that sits where the photo does and moves as it does.
//
// It's a view south from Waterloo. The horizon is just under the bottom of
// the window. The cloud doesn't come down that far: it bunches up and thins
// out about four fifths of the way down, with open sky under it. Under the
// horizon is the far haze, which goes on down as far as the page does
// (the canvas runs out eventually; the page carries on in the haze's
// colour, --sky-floor-hsl, so there's no telling where):
//
//   the air       deep overhead and paler towards the horizon, in the
//                 colours the sun's height gives it: blue by day, the
//                 horizon going orange on the sun's side as it sets and
//                 the rest following it down through twilight to night
//   the sun       where it is, overexposed, with the glare round it; red
//                 and dim on the horizon; a pale disc behind thin cloud
//                 or fog, gone behind thick
//   the moon      where it is and in its phase, lit from the side the sun
//                 is really on, the seas showing; a halo round it in haze
//   stars         at night, most of them faint and a few bright, a little
//                 colour in them, twinkling (more, low down, where there's
//                 more air to look through); and now and then a meteor
//   cloud         of all ten kinds, at three levels (src/lib/weather/index.ts
//                 says which and how much): ice streaks, sheets and
//                 grains up high, a veil or a mackerel sky in the middle,
//                 heaps, lumpy sheets, flat ones and rain cloud low down;
//                 with a halo round the sun or moon behind a sheet of ice.
//                 Each is on a flat layer overhead, seen in perspective, so it
//                 bunches up towards the horizon. Its shapes are fractal
//                 noise, pushed about by more noise; how much sky it
//                 covers is the weather's doing. It's lit: thin where the
//                 light comes through, dark where there's more cloud
//                 between it and the sun, bright rims round the sun
//                 itself. At night what lights it is the moon from above
//                 and the town from below (a dull orange, and a lot of it
//                 when there's snow about to throw it back up). It drifts
//                 with the wind.
//   fog           all of that fading into grey, thickest low down, in
//                 slow banks
//
// Nothing here is a picture: it's all worked out as it's drawn. It costs
// little all the same, and no more than the graphics card can take (gpu.ts
// sizes it up: the levels, below), a few dozen times a second while
// anything's moving, and hardly at all under a still, clear, daytime sky.
// With prefers-reduced-motion it's a still.
//
// This file is what the sky is: its colours, its lights, how much cloud of
// what kind, how it gets from one state to the next, and when a frame's
// due. What puts a frame on the screen is one of two renderers, by the
// quality (gpu.ts): WebGL (skyGl.ts) for the low, and WebGPU (skyGpu.ts)
// for the medium and the high. Medium is WebGL's too where there's no
// WebGPU; high is WebGPU's alone.
//
// With neither there's a plain gradient in the same colours (style.css,
// from --sky-top and --sky-low, which are set here either way), and that's
// also what's there for the moment a WebGPU sky takes to get ready.

import { scene, type LowCloud, type Scene } from "./index";
import { gpuQuality, startGpu, webgpu, webgpuFailed, webgpuState } from "./gpu";
import { flash } from "./lightning";
import {
	CLOUD_END,
	HORIZON,
	type Frame,
	type Look,
	type Numbers,
	type Rgb,
	type SkyRenderer,
} from "./skyFrame";
import { createGlSky } from "./skyGl";
import type { GpuSkyLevel } from "./skyGpu";

// The air's colours by the sun's height in degrees: straight up, at the
// horizon, and at the horizon under the sun. (sRGB, 0-255.) By day it's a
// soft mid blue, a little deeper than a real sky's (after the Weather app
// in Windows 10): the page's white text is read straight off it.
const AIR: [number, Rgb, Rgb, Rgb][] = [
	[-18, [5, 8, 19], [13, 17, 31], [13, 17, 31]],
	[-12, [8, 13, 33], [23, 31, 59], [44, 40, 70]],
	[-6, [19, 31, 72], [86, 84, 112], [196, 112, 70]],
	[-2, [33, 53, 110], [150, 122, 122], [242, 140, 68]],
	[2, [50, 84, 150], [190, 162, 142], [255, 172, 90]],
	[8, [40, 100, 178], [108, 152, 204], [232, 198, 160]],
	[20, [32, 102, 188], [84, 148, 210], [118, 170, 220]],
	[50, [28, 98, 190], [74, 142, 210], [100, 160, 218]],
];
// ...and the sun's own, through that much air
const SUN: [number, Rgb][] = [
	[-3, [255, 96, 40]],
	[0, [255, 130, 56]],
	[4, [255, 180, 100]],
	[10, [255, 226, 184]],
	[30, [255, 250, 240]],
];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
];
const scale = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: Rgb, b: Rgb): Rgb => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (lo: number, hi: number, v: number) => {
	const t = clamp01((v - lo) / (hi - lo));
	return t * t * (3 - 2 * t);
};

// a value between the rows either side of `at`
function ramp<T extends [number, ...Rgb[]]>(rows: T[], at: number, column: number): Rgb {
	if (at <= rows[0][0]) return rows[0][column] as Rgb;
	for (let i = 1; i < rows.length; i++) {
		if (at <= rows[i][0]) {
			const t = (at - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]);
			return mix(rows[i - 1][column] as Rgb, rows[i][column] as Rgb, t);
		}
	}
	return rows[rows.length - 1][column] as Rgb;
}

/** The colour of the sky (somewhere between overhead and the horizon) with the sun that many degrees up: for showing a day at a glance. */
export function airTint(alt: number) {
	const c = mix(ramp(AIR, alt, 1), mix(ramp(AIR, alt, 2), ramp(AIR, alt, 3), 0.5), 0.45);
	return `rgb(${c.map((v) => Math.round(v)).join(" ")})`;
}

function lookOf(s: Scene): Look {
	const alt = s.sun.alt;
	const day = s.day;
	const zenith = ramp(AIR, alt, 1);
	const horizon = ramp(AIR, alt, 2);
	const sunside = ramp(AIR, alt, 3);
	const sun = ramp(SUN, alt, 1);

	// the moon gives light in proportion to how much of it is lit and
	// whether it's up
	const moonUp = smooth(-3, 6, s.moon.alt);
	const moonlight = moonUp * (0.15 + 0.85 * s.moon.fraction);
	// the town's glow on the cloud base: more with more cloud to catch it,
	// and far more with snow in the air or on the ground
	const snowy = s.snow > 0 ? 1 : 0;
	const town = mix([34, 25, 20], [84, 58, 50], snowy);
	const townAmount = (0.45 + 0.55 * s.cover) * (1 + 0.5 * s.fog);

	// cloud by day: white where the sun's on it (taking the sun's colour
	// when that's low), blue-grey underneath; both darker the heavier it is
	const low = 1 - smooth(0, 14, alt); // the sun low: its colour takes over
	const lightDay = mix(mix([255, 255, 255], sun, 0.25), mix(sun, sunside, 0.4), low * 0.75);
	// (and none of it white: the brightest cloud is still something white
	// text can be read on, a pale blue that the deep sky makes look bright)
	const litDay = scale(mix(lightDay, horizon, 0.45), 0.74 - 0.26 * s.gloom);
	const darkDay = scale(mix([70, 100, 146], [66, 72, 88], s.gloom), 1 - 0.3 * s.gloom);
	// ...and by night: moonlit on top, the town's light below
	const litNight = add(scale([52, 62, 88], moonlight), scale(town, 0.55 * townAmount));
	const darkNight = add([7, 8, 13], scale(town, townAmount));

	const fogDay = scale([118, 128, 146], 1 - 0.2 * s.gloom);
	const fogNight = add([17, 18, 23], scale(town, 0.8));

	return {
		zenith,
		horizon,
		sunside,
		sun,
		sunPower: smooth(-3.5, 1.5, alt),
		moonPower: moonUp,
		cloudLit: mix(litNight, litDay, day),
		cloudDark: mix(darkNight, darkDay, day),
		fogTint: mix(fogNight, fogDay, day),
		stars: 1 - smooth(-13, -4, alt),
		// from a little before sunrise to a little after, and the same at
		// the other end of the day: the sun's under the cloud, and red
		glow: scale(mix(sunside, sun, 0.35), smooth(-8, -2.5, alt) * (1 - smooth(2, 9, alt)) * 0.62),
		byMoon: 1 - smooth(-6, -1, alt),
	};
}

// What makes each kind of low cloud what it is, to the shader: how heaped
// its shapes are (1 a cumulus, 0 a flat sheet), how soft its edges, how
// big its masses (smaller numbers, bigger cloud), and how deep it is from
// base to top, as a share of how high its base is.
const LOW_SHAPES: Record<LowCloud, [number, number, number, number]> = {
	cumulus: [1, 0.8, 1, 0.42],
	stratocumulus: [0.5, 1.2, 0.7, 0.24],
	stratus: [0.04, 1.9, 0.5, 0.1],
	nimbostratus: [0.1, 1.8, 0.45, 0.3],
	cumulonimbus: [0.9, 1, 0.48, 0.85],
};

// The numbers of a scene that the sky is drawn from, apart from its
// colours: all of them things that can be part-way between two skies.
function numbersOf(s: Scene): Numbers {
	const { low, mid, high } = s.layers;
	const shape = LOW_SHAPES[low.kind];
	return {
		sunX: s.sun.x,
		sunY: s.sun.y,
		moonX: s.moon.x,
		moonY: s.moon.y,
		moonLit: s.moon.fraction,
		cover: s.cover,
		lowCover: low.cover,
		puff: shape[0],
		soft: shape[1],
		size: shape[2],
		thick: shape[3],
		midCover: mid.cover,
		midCells: mid.kind === "altocumulus" ? 1 : 0,
		highCover: high.cover,
		fibre: high.kind === "cirrus" ? 1 : 0,
		grain: high.kind === "cirrocumulus" ? 1 : 0,
		windy: s.windy,
		gloom: s.gloom,
		fog: s.fog,
		day: s.day,
	};
}
const cloneLook = (l: Look): Look => {
	const copy = { ...l } as Look;
	for (const key of Object.keys(l) as (keyof Look)[]) {
		const v = l[key];
		if (typeof v !== "number") (copy[key] as Rgb) = [v[0], v[1], v[2]];
	}
	return copy;
};
// how long the sky takes to get most of the way from one state to the next
const EASE_S = 0.45;

// How well it's drawn, by what the graphics card is good for (gpu.ts), and
// with what.
//
// With WebGL (skyGl.ts: the low quality, and the medium where there's no
// WebGPU) it's one shader over the whole canvas, and the levels are how
// much that shader does: how fine the cloud's shapes are (octaves of
// noise), how many steps the light is followed through it, whether its
// edges are eaten into, whether there's scud under it, and whether heaped
// cloud has the look of depth (RELIEF: its lit sides showing past its base).
//
// With WebGPU (skyGpu.ts: the medium and the high) the cloud is drawn on
// its own, smaller than the canvas and built up over several frames, and
// the levels are how big, and whether it's the real thing: at high the
// line of sight is marched up through cloud that has depth, with more
// steps towards the light at each, shafts of light come down through the
// gaps, and lightning lights it from inside.
//
// Either way: how many pixels there are to draw (per CSS pixel, with and
// without stars to keep sharp, and in all), and how often.
interface Level {
	scale: number;
	starScale: number;
	maxPixels: number;
	fps: number;
}
const GL_LEVELS: Record<"low" | "medium", Level & { defines: string }> = {
	low: {
		defines: "#define OCTAVES 4\n#define STEPS 2\n",
		scale: 0.4,
		starScale: 0.75,
		maxPixels: 900_000,
		fps: 15,
	},
	medium: {
		defines: "#define OCTAVES 5\n#define STEPS 3\n#define DETAIL\n#define LAYERS\n#define RELIEF\n",
		scale: 0.5,
		starScale: 1,
		maxPixels: 2_400_000,
		fps: 24,
	},
};
// (WebGPU's pixels are counted over the part of the canvas that's sky: what's
// under the horizon is one flat colour and costs next to nothing, and on a
// wide window that's most of the canvas. See sizeOf.)
const GPU_LEVELS: Record<"medium" | "high", Level & { cloud: GpuSkyLevel }> = {
	medium: {
		scale: 0.75,
		starScale: 1,
		maxPixels: 1_700_000,
		fps: 30,
		cloud: { volumetric: false, scale: 0.5, maxPixels: 340_000, rays: false },
	},
	high: {
		scale: 1,
		starScale: 1.25,
		maxPixels: 2_600_000,
		fps: 30,
		cloud: { volumetric: true, scale: 0.75, maxPixels: 600_000, rays: true },
	},
};
// (and no canvas bigger than this, whatever's in it)
const MOST_PIXELS = 5_200_000;
const STILL_MS = 4000;
const METEOR_GAP_MS: [number, number] = [25_000, 90_000];
const METEOR_MS = 650;
// how long one canvas takes to fade in over another (style.css: .sky-canvas)
const SWAP_MS = 1300;

// "h, s%, l%", the way the stylesheet keeps the colours it puts an alpha on
function hslOf(c: Rgb) {
	const [r, g, b] = c.map((v) => Math.min(255, Math.max(0, v)) / 255);
	const hi = Math.max(r, g, b);
	const lo = Math.min(r, g, b);
	const l = (hi + lo) / 2;
	const d = hi - lo;
	let h = 0;
	let s = 0;
	if (d > 0) {
		s = d / (1 - Math.abs(2 * l - 1));
		h = hi === r ? ((g - b) / d) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
		h *= 60;
		if (h < 0) h += 360;
	}
	return `${h.toFixed(1)}, ${(s * 100).toFixed(1)}%, ${(l * 100).toFixed(1)}%`;
}
// what the haze under the horizon is dimmed towards and by how much, for
// the page that's read over it
const FLOOR_DARK: Rgb = [7, 11, 19];
const FLOOR_DIM = 0.46;

const css = (c: Rgb) => `rgb(${c.map((v) => Math.round(Math.min(255, v))).join(" ")})`;

declare global {
	interface Window {
		__skyCleanup?: () => void;
		/** What's drawing the sky, and how it's getting on: for the console. */
		__sky?: () => Record<string, unknown>;
	}
}

export function startSky() {
	window.__skyCleanup?.();

	const host = document.querySelector<HTMLElement>(".page-bg-photo");
	if (!host) return;
	const root = document.documentElement;
	const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

	startGpu();

	// What's drawing, and how well. There's one renderer at a time, with a
	// canvas of its own (a canvas is WebGL's or WebGPU's for good, so a
	// change of one for the other is a change of canvas): the new one fades
	// in over the old, which is then thrown away.
	let renderer: SkyRenderer | null = null;
	let level: Level = GL_LEVELS.low;
	let drawing = ""; // what `renderer` is, or is about to be: "webgpu:high"
	let attempt = 0; // (a WebGPU sky takes a moment to make: this says whether it's still wanted)
	let ended = false;
	const leaving: { renderer: SkyRenderer; timer: number }[] = [];

	const retire = (old: SkyRenderer, after: number) => {
		const entry = {
			renderer: old,
			timer: window.setTimeout(() => {
				leaving.splice(leaving.indexOf(entry), 1);
				old.destroy();
				old.canvas.remove();
			}, after),
		};
		leaving.push(entry);
	};

	const install = (made: SkyRenderer, at: Level, fade: boolean) => {
		const old = renderer;
		renderer = made;
		level = at;
		made.canvas.className = "sky-canvas";
		made.canvas.setAttribute("aria-hidden", "true");
		// (it comes in once there's something in it: drawn() takes this off)
		if (fade || old) made.canvas.classList.add("is-coming");
		host.appendChild(made.canvas);
		if (old) retire(old, SWAP_MS);
		root.classList.add("has-sky");
		drawnSize = "";
		resize();
		dirty = true;
		start();
	};

	const choose = () => {
		if (ended) return;
		const quality = gpuQuality();
		const gpu = quality !== "low" && webgpuState() !== "no";
		const what = `${gpu ? "webgpu" : "webgl"}:${quality}`;
		if (what === drawing) return;
		drawing = what;
		const mine = ++attempt;

		if (!gpu) {
			// (high is WebGPU's alone, and gpuQuality() never says high without it)
			const at = GL_LEVELS[quality === "low" ? "low" : "medium"];
			const made = createGlSky(at.defines);
			if (made) install(made, at, false);
			else if (!renderer) root.classList.remove("has-sky");
			return;
		}

		// WebGPU: the device, the shaders and the noise all take a moment, none
		// of it on this thread. Until it's ready, whatever was drawing carries
		// on; if nothing was, there's the stylesheet's gradient.
		const at = GPU_LEVELS[quality as "medium" | "high"];
		const began = performance.now();
		(async () => {
			const [device, { createGpuSky }] = await Promise.all([webgpu(), import("./skyGpu")]);
			if (mine !== attempt || ended) return;
			if (!device) {
				// (none after all: gpu.ts has said so, and medium is WebGL's)
				drawing = "";
				choose();
				return;
			}
			try {
				const made = await createGpuSky(device, at.cloud);
				if (mine !== attempt || ended) {
					made.destroy();
					return;
				}
				console.debug(
					`[gpu] sky: webgpu, ${quality}, ready in ${Math.round(performance.now() - began)}ms`
				);
				install(made, at, true);
			} catch (error) {
				if (mine !== attempt || ended) return;
				console.warn("sky: webgpu", error);
				webgpuFailed("the sky couldn't be drawn with it", error);
				drawing = "";
				choose();
			}
		})();
	};

	let now: Scene = scene();
	let look = lookOf(now);
	// What's drawn isn't `now` and `look` themselves but `nums` and `shown`,
	// which follow them: when the weather changes (or the time's dragged
	// about, on the weather page) the sky goes over to the new state in a
	// second or so rather than at a stroke. The colours cross over, the sun
	// and moon travel, cloud thickens or thins and changes its kind by
	// degrees.
	let goal = numbersOf(now);
	let nums = { ...goal };
	let shown: Look = cloneLook(look);
	let settling = false;
	const settle = (dt: number) => {
		const k = reduceMotion.matches ? 1 : 1 - Math.exp(-dt / EASE_S);
		let going = false;
		// (cloud that isn't there yet can be any kind: it comes in as its own)
		if (nums.lowCover < 0.02)
			for (const key of ["puff", "soft", "size", "thick"] as const) nums[key] = goal[key];
		if (nums.midCover < 0.02) nums.midCells = goal.midCells;
		if (nums.highCover < 0.02) {
			nums.fibre = goal.fibre;
			nums.grain = goal.grain;
		}
		for (const key of Object.keys(goal) as (keyof Numbers)[]) {
			const left = goal[key] - nums[key];
			if (Math.abs(left) > 0.0015) {
				nums[key] += left * k;
				going = true;
			} else nums[key] = goal[key];
		}
		for (const key of Object.keys(look) as (keyof Look)[]) {
			const to = look[key];
			if (typeof to === "number") {
				const from = shown[key] as number;
				const left = to - from;
				if (Math.abs(left) > 0.0015) {
					(shown[key] as number) = from + left * k;
					going = true;
				} else (shown[key] as number) = to;
				continue;
			}
			const from = shown[key] as Rgb;
			for (let i = 0; i < 3; i++) {
				const left = to[i] - from[i];
				if (Math.abs(left) > 0.3) {
					from[i] += left * k;
					going = true;
				} else from[i] = to[i];
			}
		}
		return going;
	};
	let cssW = 0;
	let left = 0; // the canvas's left edge, in the window (negative: under a rail)
	let cssH = 0;
	// The window's height, as the sky has it: with a phone's bars put away.
	// They come and go as the page scrolls, and a sky that's laid out by the
	// window as it is that moment grows and shrinks with them, sun and
	// cloud and all, under whatever's being read. The layer the rain's in
	// is the height that doesn't change (100vh, which a phone takes with
	// its bars away; anywhere else it's the window's).
	const steady = document.querySelector<HTMLElement>(".page-bg-fixed");
	let winH = 1;
	let drawnSize = ""; // what resize() last found, all of it
	let dirty = true;
	let raf = 0;
	let lastDraw = 0;
	let lastTick = 0;
	let clock = Math.random() * 600; // seconds of sky time
	let driftX = Math.random() * 40;
	let driftY = Math.random() * 40;
	let flashed = false; // lightning last frame (one more draw, to put it out)
	let hideAt = 0; // when the sky was last wanted, for fading out under the photo
	let meteorAt = performance.now() + METEOR_GAP_MS[0] * (0.3 + Math.random());
	let meteor: { from: [number, number]; to: [number, number]; t0: number } | null = null;

	// the plain version, and what the stylesheet fades the page's end into
	const paint = () => {
		const top = mix(shown.zenith, shown.cloudDark, nums.cover * 0.85);
		const lowSky = mix(shown.horizon, shown.cloudDark, nums.cover * 0.7);
		root.style.setProperty("--sky-top", css(mix(top, shown.fogTint, nums.fog * 0.7)));
		root.style.setProperty("--sky-low", css(mix(lowSky, shown.fogTint, nums.fog * 0.85)));
		// the haze under the horizon (the shader's, colour for colour), dimmed:
		// what the sky runs down into and the rest of the page is
		const haze = mix(
			mix(shown.horizon, mix(shown.cloudDark, shown.cloudLit, 0.3), nums.cover),
			shown.fogTint,
			Math.min(1, nums.fog)
		);
		root.style.setProperty("--sky-floor-hsl", hslOf(mix(haze, FLOOR_DARK, FLOOR_DIM)));
		// (how light it is, for the scrim over all this: it goes with the
		// sky that's showing, not the one it's on its way to)
		root.style.setProperty("--daylight", nums.day.toFixed(3));
	};

	const starry = () => look.stars > 0.05 && now.cover < 0.97 && now.fog < 0.85;
	const moving = () =>
		!reduceMotion.matches && (now.cover > 0.02 || now.fog > 0 || starry());

	// How many pixels the canvas is drawn at, across and down.
	const sizeOf = () => {
		const dpr = window.devicePixelRatio || 1;
		let s = Math.min(starry() ? level.starScale : level.scale, dpr);
		// (WebGPU's budget is for the sky: all of the canvas down to a little
		// under the horizon. The rest is thrown in.)
		const counted =
			renderer?.backend === "webgpu" ? Math.min(cssH, winH * (HORIZON + 0.08)) : cssH;
		s = Math.min(s, Math.sqrt(level.maxPixels / (cssW * counted)));
		s = Math.min(s, Math.sqrt(MOST_PIXELS / (cssW * cssH)));
		return [Math.max(1, Math.round(cssW * s)), Math.max(1, Math.round(cssH * s))];
	};

	const resize = () => {
		const rect = host.getBoundingClientRect();
		cssW = Math.max(1, rect.width);
		cssH = Math.max(1, rect.height);
		// With the iPhone Duo's rail on the left the canvas starts under it,
		// that far left of the window (--rail-l, src/lib/pageBg.ts; read
		// from there, not measured: the page is scrolled across to it a
		// moment after the sizes change). Everything here is placed in the
		// window, so the sun stays where the page thinks it is and the sky
		// simply carries on under the rail.
		left = -(parseFloat(getComputedStyle(root).getPropertyValue("--rail-l")) || 0);
		winH = Math.max(window.innerHeight, steady?.offsetHeight ?? 0) || 1;
		if (!renderer) return;
		const canvas = renderer.canvas;
		const [w, h] = sizeOf();
		if (canvas.width !== w || canvas.height !== h) {
			canvas.width = w;
			canvas.height = h;
		}
		// (nothing's different, a phone's bars going aside: nothing to draw)
		const sized = `${w} ${h} ${cssW} ${cssH} ${left} ${winH} ${window.innerWidth}`;
		if (sized === drawnSize) return;
		drawnSize = sized;
		dirty = true;
	};

	// (one of these, filled in again each time: a frame's drawn every few
	// hundredths of a second for as long as the page is up)
	const frame: Frame = {
		clock: 0,
		dt: 0,
		cssW: 1,
		cssH: 1,
		winW: 1,
		winH: 1,
		left: 0,
		driftX: 0,
		driftY: 0,
		look: shown,
		nums,
		meteor: null,
		flashX: 0,
		flashY: 0,
		flashLevel: 0,
		changing: false,
		still: false,
		cloudInView: true,
	};
	const shooting = { from: [0, 0] as [number, number], to: [0, 0] as [number, number], t: 0 };

	// Draw a frame. True if whatever drew it wants another straight away.
	// (`top` is where the canvas's top is in the window just now.)
	const draw = (time: number, dt: number, top: number) => {
		if (!renderer?.alive()) return false;
		frame.clock = clock;
		frame.dt = dt;
		frame.cssW = cssW;
		frame.cssH = cssH;
		frame.winW = window.innerWidth || 1;
		frame.winH = winH;
		frame.left = left;
		frame.driftX = driftX;
		frame.driftY = driftY;
		frame.look = shown;
		frame.nums = nums;
		if (meteor) {
			shooting.from = meteor.from;
			shooting.to = meteor.to;
			shooting.t = clamp01((time - meteor.t0) / METEOR_MS);
			frame.meteor = shooting;
		} else frame.meteor = null;
		frame.flashX = flash.x;
		frame.flashY = flash.y;
		frame.flashLevel = flash.level;
		frame.changing = settling;
		frame.still = reduceMotion.matches;
		// (...and before all of the sky's off the top of the window, the
		// cloud is, which stops short of the horizon)
		frame.cloudInView = top + CLOUD_END * winH > -24;
		const again = renderer.draw(frame);
		// (a canvas that's new comes in over the old one, or over the
		// stylesheet's sky, once it has a frame in it)
		const canvas = renderer.canvas;
		if (canvas.classList.contains("is-coming") && !again)
			requestAnimationFrame(() => canvas.classList.remove("is-coming"));
		return again;
	};

	const tick = (time: number) => {
		raf = requestAnimationFrame(tick);
		const dt = Math.min(0.25, (time - lastTick) / 1000);
		lastTick = time;
		// under the photo there's nothing to draw, once it's faded over
		if (now.backdrop !== "sky") {
			if (time - hideAt > 2500) return;
		} else hideAt = time;

		const live = moving();
		if (live) {
			clock += dt;
			// cloud goes with the wind: a breeze takes minutes to cross
			const speed = (0.006 + Math.abs(now.wind) * 0.0011) * Math.sign(now.wind || 1);
			driftX -= speed * dt;
			driftY += Math.abs(speed) * 0.22 * dt;

			// a meteor, if it's a night to see one
			if (meteor && time - meteor.t0 > METEOR_MS) meteor = null;
			if (!meteor && time > meteorAt) {
				meteorAt = time + METEOR_GAP_MS[0] + Math.random() * (METEOR_GAP_MS[1] - METEOR_GAP_MS[0]);
				if (starry() && now.cover < 0.6) {
					const aspect = window.innerWidth / winH;
					const x = (0.1 + 0.8 * Math.random()) * aspect;
					const y = 0.04 + 0.4 * Math.random();
					const angle = (0.15 + 0.5 * Math.random()) * (Math.random() < 0.5 ? 1 : -1);
					const length = 0.16 + 0.22 * Math.random();
					meteor = {
						from: [x, y],
						to: [x + Math.sin(angle) * length, y + Math.cos(angle) * length],
						t0: time,
					};
				}
			}
		}
		// on its way from one sky to the next: every frame of that's drawn
		if (settling) {
			settling = settle(dt);
			paint();
			dirty = true;
		}
		const every = live ? 1000 / level.fps : STILL_MS;
		// (lightning is over in a few frames: every one of them counts)
		const flashing = flash.level > 0 || flashed;
		flashed = flash.level > 0;
		if (!dirty && !meteor && !flashing && time - lastDraw < every - 2) return;
		const since = Math.min(0.25, (time - lastDraw) / 1000);
		lastDraw = time;
		// The sky slides up as the page is read down, slower than the page.
		// Far enough down a long one, all of it is off the top of the window:
		// what shows then is the haze under the horizon, which is one colour
		// and doesn't move (unless there's fog in it), so nothing's drawn.
		const top = host.getBoundingClientRect().top;
		if (!dirty && nums.fog <= 0 && top + HORIZON * 1.1 * winH < -24) return;
		dirty = draw(time, since, top);
	};

	const onWeather = () => {
		const was = starry();
		now = scene();
		look = lookOf(now);
		goal = numbersOf(now);
		// (tick() takes it from here; with nothing ticking, it's there at once)
		settling = true;
		if (!raf) {
			settle(1e6);
			paint();
		}
		if (starry() !== was) resize();
		dirty = true;
	};

	const start = () => {
		if (raf || !renderer || document.visibilityState !== "visible") return;
		lastTick = lastDraw = performance.now();
		dirty = true;
		raf = requestAnimationFrame(tick);
	};
	const stop = () => {
		if (raf) cancelAnimationFrame(raf);
		raf = 0;
	};
	const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
	const onMotionPref = () => {
		dirty = true;
	};
	// the card's been sized up (gpu.ts), or a quality's been picked: draw as
	// well as it can take, with whatever does that
	const onQuality = () => choose();
	// the WebGPU device has gone, and whatever was made with it: start again
	// (with a new one, if there's one to be had)
	const onDeviceLost = () => {
		if (renderer?.backend !== "webgpu") return;
		renderer.destroy();
		renderer.canvas.remove();
		renderer = null;
		drawing = "";
		root.classList.remove("has-sky");
		choose();
	};

	paint();
	resize();
	choose();
	const sizes = new ResizeObserver(resize);
	sizes.observe(host);
	window.addEventListener("resize", resize);
	window.addEventListener("weatherchange", onWeather);
	window.addEventListener("gpuquality", onQuality);
	window.addEventListener("webgpulost", onDeviceLost);
	document.addEventListener("visibilitychange", onVisibility);
	reduceMotion.addEventListener("change", onMotionPref);
	start();

	window.__sky = () => ({
		drawing,
		backend: renderer?.backend ?? null,
		canvas: renderer ? [renderer.canvas.width, renderer.canvas.height] : null,
		css: [cssW, cssH],
		fps: level.fps,
		...(renderer as SkyRenderer & { stats?: () => Record<string, unknown> })?.stats?.(),
	});

	window.__skyCleanup = () => {
		ended = true;
		stop();
		sizes.disconnect();
		window.removeEventListener("resize", resize);
		window.removeEventListener("weatherchange", onWeather);
		window.removeEventListener("gpuquality", onQuality);
		window.removeEventListener("webgpulost", onDeviceLost);
		document.removeEventListener("visibilitychange", onVisibility);
		reduceMotion.removeEventListener("change", onMotionPref);
		for (const entry of leaving) {
			clearTimeout(entry.timer);
			entry.renderer.destroy();
			entry.renderer.canvas.remove();
		}
		renderer?.destroy();
		renderer?.canvas.remove();
		renderer = null;
		window.__skyCleanup = undefined;
		window.__sky = undefined;
	};
}
