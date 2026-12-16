// What the sky (sky.ts) hands to whatever's drawing it, a frame at a time:
// WebGL (skyGl.ts) or WebGPU (skyGpu.ts). Both draw the same sky from the
// same numbers; how well is their own business.

export type Rgb = [number, number, number];

/** A scene's colours and lights. Colours are sRGB, 0-255. */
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
export const CLOUD_END = 0.8; // the cloud's thinned out to nothing by here

/**
 * Where a point of the picture (window-heights from the canvas's top left)
 * meets the cloud layer, in cloud units: the shaders' cloudAt(), for the
 * things that are the same all over a frame (where the light is, where the
 * lightning struck) and needn't be worked out per pixel.
 */
export function cloudAt(qx: number, qy: number, winW: number, winH: number): [number, number] {
	const up = Math.max(0, 1 - qy / CLOUD_END) ** (1 / 0.72);
	const el = Math.max(up, 0.02) * Math.PI * 0.36;
	const span = ((50 * Math.PI) / 180) * Math.min(1.25, Math.max(0.45, winW / winH / 1.6));
	const az = ((qx * winH) / winW - 0.5) * 2 * span;
	const k = (Math.cos(el) / (Math.sin(el) + 0.16)) * 1.9;
	return [Math.sin(az) * k, Math.cos(az) * k];
}

// sRGB 0-255 to linear 0-1, which is what the shaders work in
export const linear = (c: number) => (c / 255) ** 2.2;
