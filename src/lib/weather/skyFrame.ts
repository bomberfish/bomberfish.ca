// What the sky (sky.ts) hands to whatever's drawing it, a frame at a time:
// WebGL (skyGl.ts) or WebGPU (skyGpu.ts). Both draw the same sky from the
// same numbers; how well is their own business.

export type Rgb = [number, number, number];

/** A scene's colours and lights. Authored in sRGB, 0–255. Converted to linear light in the canvas gamut for Frame. */
export interface Look {
	zenith: Rgb;
	horizon: Rgb;
	sunside: Rgb;
	sun: Rgb;
	sunPower: number;
	moonPower: number;
	cloudLit: Rgb;
	cloudDark: Rgb;
	fogTint: Rgb;
	stars: number;
	/** The low sun's light on cloud above the shadow of the ground (twilight's pinks), already scaled. */
	glow: Rgb;
	/** The light the clouds are lit by: 0 the sun, 1 the moon. */
	byMoon: number;
}

/** The rest of a scene: everything that can be part-way between two skies. */
export interface Numbers {
	sunX: number;
	sunY: number;
	moonX: number;
	moonY: number;
	moonLit: number;
	cover: number;
	lowCover: number;
	/** How heaped the low cloud is: 1 a cumulus, 0 a flat sheet. */
	puff: number;
	soft: number;
	size: number;
	/** How deep the low cloud is, as a share of how high its base is. */
	thick: number;
	midCover: number;
	midCells: number;
	highCover: number;
	fibre: number;
	grain: number;
	windy: number;
	rain: number;
	slant: number;
	gloom: number;
	fog: number;
	day: number;
}

/** One frame's worth of sky. Lengths are CSS px unless they say otherwise. */
export interface Frame {
	/** Seconds of sky time (it stops when nothing's moving). */
	clock: number;
	/** Seconds since the frame before this one was drawn. */
	dt: number;
	/** The canvas. */
	cssW: number;
	cssH: number;
	/** The window, as the sky has it. */
	winW: number;
	winH: number;
	/** Where the canvas's left edge is in the window. */
	left: number;
	/** How far the cloud has blown, in cloud units. */
	driftX: number;
	driftY: number;
	look: Look;
	nums: Numbers;
	/** A meteor: from and to (window-heights), and how far along it is; null for none. */
	meteor: { from: [number, number]; to: [number, number]; t: number } | null;
	/** Lightning: where (window-heights), and how bright (0 for none). */
	flashX: number;
	flashY: number;
	flashLevel: number;
	/** On its way from one sky to another: what was drawn last frame is out of date. */
	changing: boolean;
	/** Nothing moves (prefers-reduced-motion): this frame is a still. */
	still: boolean;
	/** Whether the part of the canvas that has cloud in it is on screen at all. */
	cloudInView: boolean;
}

/** Something that draws frames into a canvas of its own. */
export interface SkyRenderer {
	readonly canvas: HTMLCanvasElement;
	readonly backend: "webgl" | "webgpu";
	readonly colorSpace: PredefinedColorSpace;
	/** False once it can't draw any more (its context's gone). */
	alive(): boolean;
	/**
	 * Draw a frame. True if it wants another straight after, whatever the
	 * frame rate, and whether or not anything's moved (WebGPU's sky is
	 * built up over several frames).
	 */
	draw(frame: Frame): boolean;
	destroy(): void;
}

/** The picture's layout, which index.ts (the sun and moon) and both sets of shaders share. */
export const HORIZON = 1.04; // of the window's height, from its top
export const CLOUD_END = 0.99; // the cloud's thinned out to nothing by here

/** Use the same cutoff for the night resolution and the star textures. */
export function starsVisible(look: Look, nums: Numbers) {
	return look.stars > 0.01 && nums.lowCover < 0.99 && nums.fog < 0.97;
}

/**
 * Where a point of the picture (window-heights from the canvas's top left)
 * meets the cloud layer, in cloud units: the shaders' cloudAt(), for the
 * things that are the same all over a frame (where the light is, where the
 * lightning struck) and needn't be worked out per pixel.
 */
export function cloudAt(qx: number, qy: number, winW: number, winH: number): [number, number] {
	// A tilted view of a horizontal plane. Bound the distance just
	// beyond the visible haze, including for a sun below the horizon.
	const depth = 1 / (1.095 - Math.min(qy, CLOUD_END));
	return [(qx - (0.5 * winW) / winH) * 2.36 * depth, (1.04 + 1.67 * qy) * depth];
}

// Display P3 and sRGB have the same transfer curve. Work in linear
// light all the way from the colour stops through the cloud passes.
function linear(value: number) {
	const v = value / 255;
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function linearLook(look: Look, space: PredefinedColorSpace): Look {
	// At reach 0, convert sRGB to P3 with the D65 primary matrix, keeping
	// the colour unchanged. At 1, use the same stops on the wider primaries.
	// Keep neutrals and haze faithful, let the sky and warm light go further.
	const colour = (rgb: Rgb, reach: number): Rgb => {
		const [r, g, b] = rgb.map(linear);
		if (space === "srgb") return [r, g, b];
		const k = 1 - reach;
		return [
			r + k * 0.177538 * (g - r),
			g + k * 0.033194 * (r - g),
			b + k * (0.017083 * (r - b) + 0.072397 * (g - b)),
		];
	};
	return {
		...look,
		zenith: colour(look.zenith, 0.75),
		horizon: colour(look.horizon, 0.28),
		sunside: colour(look.sunside, 0.9),
		sun: colour(look.sun, 1),
		cloudLit: colour(look.cloudLit, 0.5),
		cloudDark: colour(look.cloudDark, 0.15),
		fogTint: colour(look.fogTint, 0),
		glow: colour(look.glow, 1),
	};
}
