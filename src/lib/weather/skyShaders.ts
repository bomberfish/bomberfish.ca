// The WebGPU sky's shaders (skyGpu.ts runs them). WGSL, in pieces that are
// put together there: what they all share, then one piece per pass.
//
// The picture is the same one skyGl.ts draws, laid out the same way (see
// sky.ts for what's in it); what's different is how it's got at.
//
//   noise     Nothing here hashes its way to a random number per pixel.
//             All the noise the sky is made of is worked out once, when the
//             page loads, into textures that repeat (BAKE_2D, BAKE_3D), and
//             a cloud's shape is then a handful of texture reads.
//   cloud     Drawn on its own, into a picture smaller than the canvas that
//             covers the visible cloud layer (CLOUD_VOLUME). Each frame looks at a slightly
//             different spot inside every pixel and a slightly different
//             set of depths along the line of sight, and is laid over the
//             frames before it, so what's on screen is a few dozen frames'
//             worth of looking.
//   rays      At high: how much open sky there is between each bit of the
//             picture and the light, which is where the shafts of light
//             under broken cloud come from (RAYS).
//   stars     Each star is an instance, accumulating light into a
//             floating-point image that the clouds can obscure.
//   the rest  Air, moon, sun, haze and fog are cheap and want to be
//             sharp: they're drawn at the canvas's full size, with the cloud
//             laid in (COMPOSITE).

import { CLOUD_END, HORIZON } from "./skyFrame";

/** The size of the 2D noise textures, and of the 3D one, in texels a side. */
export const NOISE_2D = 1024;
export const NOISE_3D = 128;

// ---------------------------------------------------------------------------
// Noise, baked.
//
// Value noise on a grid, as the WebGL sky has it, but the grid wraps: every
// octave is the last turned and doubled (so the grid never shows), and a
// turned grid only wraps if its turn takes whole steps to whole steps, so
// each octave's grid is spanned by a pair of whole numbers (M: 3-4-5
// triangles and their near relations), and a point of it is found by
// folding it back into the first tile.
// ---------------------------------------------------------------------------

const HASH = /* wgsl */ `
fn pcg(v: u32) -> u32 {
	let s = v * 747796405u + 2891336453u;
	let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
	return (w >> 22u) ^ w;
}
fn hash3(x: i32, y: i32, z: i32) -> u32 {
	return pcg(u32(x) + pcg(u32(y) + pcg(u32(z))));
}
fn rnd(x: i32, y: i32, z: i32) -> f32 {
	return f32(hash3(x, y, z) >> 8u) / 16777216.0;
}
`;

const TRIANGLE = /* wgsl */ `
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
	// (one triangle that covers the lot)
	return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
`;

/**
 * The 2D noise: two textures, four channels each. Entry points fsA and fsC.
 *
 *   A.r, A.g  two lots of three-octave noise (the GLSL's fbm3), 32 units a tile
 *   A.b, A.a  the low cloud's finer octaves (its third to fifth), smooth and
 *             billowed, 16 units a tile
 *   C.r       the low cloud's two coarsest octaves: where its masses are.
 *             64 units a tile, so no two clouds in sight are the same one
 *   C.g, C.b  two lots of plain one-octave noise, 32 units a tile
 *   C.a       slow two-octave noise: how tall each heap of cloud is
 */
export const BAKE_2D = /* wgsl */ `
${HASH}
${TRIANGLE}

fn fdiv(n: i32, d: i32) -> i32 {
	let q = n / d;
	return select(q, q - 1, (n % d) < 0);
}
// a random number for a point of the grid M spans, the same for every point
// that's it again a tile over
fn at(i: vec2i, m: vec2i, seed: i32) -> f32 {
	let det = m.x * m.x + m.y * m.y;
	let k1 = fdiv(m.x * i.x - m.y * i.y, det);
	let k2 = fdiv(m.y * i.x + m.x * i.y, det);
	let w = i - k1 * vec2i(m.x, -m.y) - k2 * vec2i(m.y, m.x);
	return rnd(w.x, w.y, seed);
}
fn vnoise(uv: vec2f, m: vec2i, seed: i32) -> f32 {
	let a = f32(m.x);
	let b = f32(m.y);
	let p = vec2f(a * uv.x + b * uv.y, a * uv.y - b * uv.x);
	let i = vec2i(floor(p));
	let f = fract(p);
	let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return mix(mix(at(i, m, seed), at(i + vec2i(1, 0), m, seed), s.x),
	           mix(at(i + vec2i(0, 1), m, seed), at(i + vec2i(1, 1), m, seed), s.x), s.y);
}
fn fbm3(uv: vec2f, seed: i32) -> f32 {
	return (0.5 * vnoise(uv, vec2i(32, 0), seed) +
	        0.25 * vnoise(uv, vec2i(51, 38), seed + 1) +
	        0.125 * vnoise(uv, vec2i(36, 123), seed + 2)) / 0.875;
}
fn billow(n: f32) -> f32 { return abs(2.0 * n - 1.0) + 0.17; }

@fragment fn fsA(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = pos.xy / ${NOISE_2D}.0;
	let n3 = vnoise(uv, vec2i(18, 61), 21);
	let n4 = vnoise(uv, vec2i(-45, 120), 22);
	let n5 = vnoise(uv, vec2i(-216, 138), 23);
	let plain = (0.125 * n3 + 0.0625 * n4 + 0.03125 * n5) / 0.21875;
	let heaped = (0.125 * billow(n3) + 0.0625 * billow(n4) + 0.03125 * billow(n5)) / 0.21875;
	// (billowed noise runs to 1.17: it's kept as a share of that)
	return vec4f(fbm3(uv, 1), fbm3(uv, 11), plain, heaped / 1.17);
}

@fragment fn fsC(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let uv = pos.xy / ${NOISE_2D}.0;
	let masses = (0.5 * vnoise(uv, vec2i(64, 0), 31) + 0.25 * vnoise(uv, vec2i(102, 77), 32)) / 0.75;
	let tall = (0.65 * vnoise(uv, vec2i(40, 0), 41) + 0.35 * vnoise(uv, vec2i(63, 48), 42));
	return vec4f(masses, vnoise(uv, vec2i(32, 0), 51), vnoise(uv, vec2i(32, 0), 61), tall);
}
`;

/**
 * The 3D noise, for cloud that has depth: a compute shader, since it's a
 * texture's worth of slices. Cells of noise (Worley's: each point is as
 * bright as it's near the middle of its cell, which heaped up makes
 * billows) at five sizes, and smooth noise to give the billows somewhere to
 * be.
 *
 *   r   smooth noise swollen with billows (Schneider's "Perlin-Worley"):
 *       the shape of a cloud's lumps
 *   g   billows, coarse to fine: what its edges are eaten into by
 *   b   the same an octave up: finer still
 *   a   the same an octave down: slow, for the pouches that hang under heavy cloud
 */
export const BAKE_3D = /* wgsl */ `
${HASH}
@group(0) @binding(0) var dst: texture_storage_3d<rgba8unorm, write>;

fn rnd3(c: vec3i, cells: i32, seed: i32) -> vec3f {
	let w = ((c % cells) + cells) % cells;
	let h = hash3(w.x + seed * 977, w.y, w.z);
	return vec3f(f32(h & 1023u), f32((h >> 10u) & 1023u), f32((h >> 20u) & 1023u)) / 1023.0;
}
fn worley(p: vec3f, cells: i32, seed: i32) -> f32 {
	let x = p * f32(cells);
	let i = vec3i(floor(x));
	let f = fract(x);
	var d = 9.0;
	for (var dz = -1; dz <= 1; dz++) {
		for (var dy = -1; dy <= 1; dy++) {
			for (var dx = -1; dx <= 1; dx++) {
				let o = vec3i(dx, dy, dz);
				let v = vec3f(o) + rnd3(i + o, cells, seed) - f;
				d = min(d, dot(v, v));
			}
		}
	}
	return 1.0 - min(sqrt(d), 1.0);
}
fn grad(c: vec3i, cells: i32, seed: i32, f: vec3f) -> f32 {
	return dot(rnd3(c, cells, seed) * 2.0 - 1.0, f);
}
fn perlin(p: vec3f, cells: i32, seed: i32) -> f32 {
	let x = p * f32(cells);
	let i = vec3i(floor(x));
	let f = fract(x);
	let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	let a = mix(mix(grad(i, cells, seed, f), grad(i + vec3i(1, 0, 0), cells, seed, f - vec3f(1.0, 0.0, 0.0)), s.x),
	            mix(grad(i + vec3i(0, 1, 0), cells, seed, f - vec3f(0.0, 1.0, 0.0)), grad(i + vec3i(1, 1, 0), cells, seed, f - vec3f(1.0, 1.0, 0.0)), s.x), s.y);
	let b = mix(mix(grad(i + vec3i(0, 0, 1), cells, seed, f - vec3f(0.0, 0.0, 1.0)), grad(i + vec3i(1, 0, 1), cells, seed, f - vec3f(1.0, 0.0, 1.0)), s.x),
	            mix(grad(i + vec3i(0, 1, 1), cells, seed, f - vec3f(0.0, 1.0, 1.0)), grad(i + vec3i(1, 1, 1), cells, seed, f - vec3f(1.0, 1.0, 1.0)), s.x), s.y);
	return mix(a, b, s.z);
}

@compute @workgroup_size(4, 4, 4) fn bake(@builtin(global_invocation_id) id: vec3u) {
	let p = (vec3f(id) + 0.5) / ${NOISE_3D}.0;
	let w3 = worley(p, 3, 1);
	let w6 = worley(p, 6, 2);
	let w12 = worley(p, 12, 3);
	let w24 = worley(p, 24, 4);
	let w48 = worley(p, 48, 5);
	let smooth3 = clamp(0.5 + 0.9 * (perlin(p, 6, 6) + 0.5 * perlin(p, 12, 7) + 0.25 * perlin(p, 24, 8)), 0.0, 1.0);
	let lumps = 0.625 * w6 + 0.25 * w12 + 0.125 * w24;
	// (the smooth noise, pushed up wherever there's a billow)
	let shape = clamp(0.5 + 0.68 * (smooth3 - 0.5) + 0.96 * (lumps - 0.47), 0.0, 1.0);
	textureStore(dst, id, vec4f(
		shape,
		0.625 * w12 + 0.25 * w24 + 0.125 * w48,
		0.625 * w24 + 0.375 * w48,
		0.625 * w3 + 0.25 * w6 + 0.125 * w12));
}
`;

/** Smaller copies of a 3D texture, for reading it from far off: each level from the one above. */
export const MIP_3D = /* wgsl */ `
@group(0) @binding(0) var src: texture_3d<f32>;
@group(0) @binding(1) var dst: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4, 4, 4) fn shrink(@builtin(global_invocation_id) id: vec3u) {
	let at = vec3i(id) * 2;
	var sum = vec4f(0.0);
	for (var k = 0; k < 8; k++) {
		sum += textureLoad(src, at + vec3i(k & 1, (k >> 1) & 1, k >> 2), 0);
	}
	textureStore(dst, id, sum / 8.0);
}
`;

/** ...and of a 2D one. */
export const MIP_2D = /* wgsl */ `
${TRIANGLE}
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var smp: sampler;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let size = vec2f(textureDimensions(src)) * 0.5;
	return textureSampleLevel(src, smp, pos.xy / size, 0.0);
}
`;

// ---------------------------------------------------------------------------
// What every pass shares.
// ---------------------------------------------------------------------------

/** How many floats the uniforms are (U, below: 22 vec4f). */
export const UNIFORM_FLOATS = 88;

export const COMMON = /* wgsl */ `
struct U {
	size: vec4f,      // the canvas, CSS px; the window, CSS px
	view: vec4f,      // the canvas's left edge in the window; device px per CSS px; seconds; the frame's number
	cbuf: vec4f,      // the cloud's picture: its size in px, the CSS px of canvas it covers (down from the top), how much of this frame goes into it
	jitter: vec4f,    // where in each of its pixels this frame looks (px); where along the line of sight (0..1); whether there's any cloud (1)
	rays: vec4f,      // the rays' picture: its size in px, the CSS px of canvas it covers, how strong they are
	drift: vec4f,     // how far the cloud has blown (cloud units); the wind, 0 calm to 1 a gale; how deep the low cloud is
	zenith: vec4f,    // rgb; the sun's power
	horizon: vec4f,   // rgb; the moon's power
	sunside: vec4f,   // rgb; how much of the moon is lit
	sunCol: vec4f,    // rgb; whose light the cloud's in: 0 the sun's, 1 the moon's
	cloudLit: vec4f,  // rgb; cover, all levels
	cloudDark: vec4f, // rgb; gloom
	fogCol: vec4f,    // rgb; fog
	glow: vec4f,      // rgb (the low sun on high cloud); stars
	lights: vec4f,    // the sun, the moon: window-heights from the canvas's top left
	light: vec4f,     // whichever's lighting the cloud: there, and where that is on the cloud layer
	low: vec4f,       // low cloud: cover, how heaped, how soft-edged, how big
	layers: vec4f,    // middle cloud: cover, how lumpy; high cloud: cover, how fibrous
	misc: vec4f,      // how grainy the high cloud is; day; the meteor (0..1 along, < 0 none); lightning's brightness
	meteor: vec4f,    // from, to
	flash: vec4f,     // lightning position; rain intensity and slant
	march: vec4f,     // view and light steps through cloud; star texture width and height
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var noiseS: sampler;
@group(0) @binding(2) var texA: texture_2d<f32>;
@group(0) @binding(3) var texC: texture_2d<f32>;
@group(0) @binding(4) var tex3: texture_3d<f32>;
@group(0) @binding(5) var clampS: sampler;

const PI = 3.14159265;
const HORIZON = ${HORIZON};
// The cloud doesn't go all the way down to it: it's thinned out to nothing
// by here (of the window's height, from its top), and under that there's
// open sky to the horizon. A page's worth of cloud is a lot of cloud.
const CLOUD_END = ${CLOUD_END};
const FLASH_COL = vec3f(0.62, 0.7, 1.0);
const MOON_COL = vec3f(0.6, 0.68, 0.9);

${TRIANGLE}

// how high a point of the picture is, 0 at the horizon to 1 overhead
// (the same squeeze as index.ts puts the sun and moon through)
fn heightAt(y: f32) -> f32 {
	return pow(max(0.0, 1.0 - y / HORIZON), 1.0 / 0.72);
}
// ...and how high in the part of it that has cloud in it: 0 where the cloud ends
fn cloudHeightAt(y: f32) -> f32 {
	return max(0.0, 1.0 - y / CLOUD_END);
}
// where a point of the picture meets the cloud layer (skyFrame.ts has this too)
fn cloudAt(q: vec2f) -> vec2f {
	let depth = 1.0 / (1.095 - min(q.y, CLOUD_END));
	return vec2f((q.x - 0.5 * u.size.z / u.size.w) * 2.36, 1.04 + 1.67 * q.y) * depth;
}
fn turn(p: vec2f) -> vec2f { return vec2f(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y); }

// the light the cloud's in
fn lamp() -> vec3f {
	return mix(u.sunCol.rgb * u.zenith.a, MOON_COL * u.horizon.a * u.sunside.a * 0.5, u.sunCol.a);
}
`;

// ---------------------------------------------------------------------------
// Cloud: what there is of it at a point. The same shapes as skyGl.ts makes
// and the same amount of sky covered, read out of the baked noise.
// ---------------------------------------------------------------------------

const SHAPES = /* wgsl */ `
// How coarse a copy of the noise to read: finer than a pixel of the picture
// is no use and only shimmers. This is the level for noise read at one
// cloud unit to the unit (32 units a tile); anything read finer adds to it.
var<private> gLod: f32;
fn lod(scale: f32) -> f32 { return max(0.0, gLod + log2(scale)); }

fn noise2(x: vec2f, l: f32) -> vec2f { return textureSampleLevel(texC, noiseS, x / 32.0, l).gb; }
fn fbmA(x: vec2f, l: f32) -> f32 { return textureSampleLevel(texA, noiseS, x / 32.0, l).r; }
fn fbmB(x: vec2f, l: f32) -> f32 { return textureSampleLevel(texA, noiseS, x / 32.0, l).g; }

// The low cloud's layer, as the wind has it: blown along, and drawn out.
fn blown(c: vec2f) -> vec2f {
	// Changing type scales the cloud about the view, never about the
	// (possibly very distant) origin of the wind's accumulated drift.
	let centre = vec2f(0.0, 2.5);
	let scale = vec2f(1.0 - 0.22 * u.drift.z, 1.0) * u.low.w;
	return (c - centre) * scale + centre + u.drift.xy;
}
fn pushAt(c: vec2f) -> vec2f {
	return noise2(c * 0.55 + u.drift.xy * 0.85 + 3.1, lod(0.55)) - 0.5;
}
// A density threshold by itself leaves opaque peaks at zero cover.
// Taper the optical thickness too, all the way to the pass cutoff.
fn presence(cover: f32) -> f32 { return smoothstep(0.01, 0.28, cover); }
// where the cloud's edge is in the noise, for how much of the sky is cloud
fn edgeOf(cover: f32) -> f32 {
	return mix(0.72, 0.12, cover * cover * (3.0 - 2.0 * cover) * 0.5 + cover * 0.5);
}

// The middle level: a sheet, in patches or whole. Altostratus is just
// that; altocumulus is the sheet broken into rows of small rounded lumps.
// It's higher, so finer, and slower across the sky.
fn midAt(c: vec2f) -> f32 {
	if (u.layers.x < 0.01) { return 0.0; }
	let m = c * 1.9 + u.drift.xy * vec2f(0.62, 0.5) + 31.0;
	let push = noise2(m * 0.6 + 5.0, lod(1.14)) - 0.5;
	// where the cloud is at all: big soft patches
	var n = fbmA(m * 0.42 + push * 0.5, lod(0.8));
	var soft = 0.3;
	if (u.layers.y > 0.01) {
		// ...and within them, altocumulus: small rounded heaps close
		// together, each its own shape, part of the same shape as the
		// patches (not holes cut out of it)
		let broken = turn(m) * 1.52 + push * 0.76 + 13.0;
		let cells = textureSampleLevel(tex3, noiseS, vec3f(broken / 10.0, u.view.z * 0.0015), lod(1.19));
		let fringe = fbmB(broken * 4.5, lod(13.0));
		let heaps = 0.38 * fbmB(broken, lod(2.9)) + 0.46 * cells.r + 0.16 * cells.g;
		n = mix(n, n * 0.52 + heaps * 0.48 + 0.18 * (fringe - 0.5), u.layers.y);
		soft = mix(soft, 0.19, u.layers.y);
	}
	let edge = mix(0.72, 0.2, u.layers.x) + 0.03 * u.layers.y;
	let d = smoothstep(edge, edge + soft, n);
	return presence(u.layers.x) * max(d, smoothstep(0.9, 1.0, u.layers.x) * (1.0 - u.layers.y) * 0.7);
}

// The high level: ice. A thin sheet (cirrostratus), or the sheet combed
// into streaks by the wind up there (cirrus: longer the harder it blows),
// or broken into grains (cirrocumulus).
fn highAt(c: vec2f) -> f32 {
	if (u.layers.z < 0.01) { return 0.0; }
	let h = c * 0.9 + u.drift.xy * 0.3 + 17.0;
	let edge = mix(0.7, 0.09, u.layers.z);
	let ripple = fbmB(turn(h) * 3.0, lod(2.7));
	let sheet = smoothstep(edge, edge + 0.34, fbmA(h * 0.62, lod(0.56)) + (ripple - 0.5) * 0.25);
	var kind = 0.72;
	if (u.layers.w > 0.01) {
		// Shear each tuft along a curved path. Shorter wisps split
		// away from the long strands at the trailing edge.
		let pull = 5.8 + 3.3 * u.drift.z;
		let curl = noise2(h * 1.2, lod(1.08)) - 0.5;
		let fray = fbmB(turn(h) * 18.4 + curl * 1.5, lod(16.56)) - 0.5;
		let twist = fbmA(turn(h) * 3.6, lod(3.24)) - 0.5;
		let comb = vec2f(h.x * 1.74 + h.y * 0.28, (h.y - 19.0) * pull - h.x * 1.36)
			+ curl * vec2f(0.6, 1.36) + vec2f(twist, twist * 0.56 + fray * 0.22);
		let fibres = fbmB(comb * vec2f(1.9, 4.1) + curl, lod(3.69 * pull));
		let n = 0.45 * fbmB(comb, lod(0.9 * pull)) + 0.31 * fibres + 0.24 * ripple + 0.21 * fray;
		kind = mix(kind, 0.035 + smoothstep(0.32, 0.69, n) * 1.36, u.layers.w);
	}
	if (u.misc.x > 0.01) {
		let g = turn(h) * 10.5 + 1.3 * (noise2(h * 3.1 + 2.0, lod(2.8)) - 0.5);
		let cells = textureSampleLevel(tex3, noiseS, vec3f(g / 12.0, 0.8), lod(3.15)).g;
		let grains = 0.4 * fbmA(g, lod(9.45)) + 0.38 * cells + 0.22 * fbmB(g * 3.6, lod(34.0));
		kind = mix(kind, smoothstep(0.35, 0.74, grains), u.misc.x);
	}
	return presence(u.layers.z) * clamp(sheet * kind, 0.0, 1.0);
}
`;

/**
 * Cloud with depth: how much of the low cloud there
 * is at a point of its layer (p) and a height in it (h, 0 at its base to 1
 * at its top). Where its masses are is the flat cloud's doing, so both
 * qualities have the same sky; what it's like from there up is the 3D
 * noise's. A heap is wide at its flat base and narrows as it goes up, each
 * to its own height, in lumps, with its edges eaten into.
 */
const VOLUME = /* wgsl */ `
// (this pixel's: the push at the cloud's base and at its top, and how
// coarse a copy of each lot of noise to read)
var<private> gPush0: vec2f;
var<private> gPush1: vec2f;
var<private> gLod3: f32;
// (and what volAt last found: how far into a lump, 0 a crease to 1 its middle)
var<private> gLump: f32;

fn volAt(p: vec2f, h: f32, fine: bool) -> f32 {
	let cover = u.low.x;
	let puff = u.low.y;
	let at = blown(p) * 1.45 + mix(gPush0, gPush1, h) * 0.65;
	let coarse = textureSampleLevel(texC, noiseS, at / 64.0, lod(0.725 * u.low.w));
	let full = smoothstep(0.9, 1.0, cover);
	// each heap to its own height (a sheet's all one height, and so is a
	// sky that's all cloud, whatever it's made of)
	let top = mix(1.0, 0.55 + 0.45 * smoothstep(0.25, 0.75, coarse.a), puff * (1.0 - full));
	let hn = h / top;
	// (a heap's sides are seen as well as its base, the more the further
	// off it is: for as much sky to show between them as between flat
	// shapes, there's a little less of each)
	let edge = edgeOf(cover) + 0.045 * puff;
	// (narrower the higher: slowly at first, so there's a body to it, then
	// rounding over into a dome)
	let lift = puff * (0.015 * hn + 0.24 * hn * hn * hn);
	// (a heap has an edge: it's the eye's way through it that makes that
	// soft. A sheet thins out.)
	let width = mix(0.17, 0.36, cover) * u.low.z * mix(1.0, 0.36, puff);
	// What the 3D noise does to the shape: lumps (a sheet's a little lumpy;
	// a heap is all lumps), and finer wear at the edges (a heap's more than
	// a sheet's, the top of it more than its flat base, and more the harder
	// it's blowing).
	let lumpy = mix(0.32, 0.59, puff);
	let worn = 0.045 + 0.1 * puff * smoothstep(0.05, 0.5, hn) + 0.04 * u.drift.z;
	// (nowhere near a cloud: no noise could make one of it)
	let mass = 0.5 + (coarse.r - 0.5) * 0.84;
	if (hn >= 1.0 || (mass + lumpy * 0.5 + 0.1 + worn < edge + lift && full <= 0.0)) { return 0.0; }

	// the 3D noise, at the scale of the cloud's shapes, drifted up through
	// slowly (which is how a cloud changes as it goes)
	let y = h * u.drift.w * 1.9 * 1.45 * u.low.w;
	let at3 = vec3f(at.x, y + u.view.z * 0.006, at.y) / 3.0;
	let noise = textureSampleLevel(tex3, noiseS, at3, max(0.0, gLod3));
	let lumps = noise.r;
	var n = mass + lumpy * (lumps - 0.5) + 0.18 * (noise.g - 0.47);
	if (fine) {
		// billows eating in from above (a cauliflower's), wisps trailing below
		let wear = textureSampleLevel(tex3, noiseS, at3 * 3.1 + vec3f(0.0, u.view.z * 0.011, 0.0), max(0.0, gLod3 + 1.63)).gb;
		let billows = 0.65 * wear.x + 0.35 * wear.y;
		n += worn * (billows - 0.49) * 1.75;
		gLump = 0.58 * lumps + 0.28 * noise.g + 0.14 * billows;
	}
	var d = smoothstep(edge + lift, edge + lift + width, n);
	// A sky that's all cloud has no holes in it, only thinner places. And no
	// flat base: the underside of it hangs down in pouches, the lower and
	// the more of them the heavier the cloud is.
	d = max(d, full * (0.21 + 0.56 * smoothstep(0.26, 0.76, n)) * (1.0 - 0.78 * h));
	let base = (0.05 + 0.1 * (1.0 - puff) + full * (0.13 + 0.21 * u.cloudDark.a)) *
		(1.0 - smoothstep(0.26, 0.76, 0.61 * noise.a + 0.24 * lumps + 0.15 * noise.g));
	// (a heap's base is flat; and every top is rounded)
	return d * presence(cover) * smoothstep(base, base + 0.06, h) * (1.0 - smoothstep(0.8, 1.0, hn));
}
`;

// ---------------------------------------------------------------------------
// How much cloud is in the way of the light itself: the same all over the
// picture, so it's worked out once a frame, into a picture of one pixel.
// ---------------------------------------------------------------------------

export const PROBE = /* wgsl */ `
${COMMON}
${SHAPES}
${VOLUME}
@fragment fn fs() -> @location(0) vec4f {
	gLod = 1.0;
	let lc = u.light.zw;
	var veil = 0.0;
	if (u.low.x > 0.01) {
		gLod3 = 1.0;
		gPush0 = pushAt(lc);
		gPush1 = pushAt(lc * (1.0 + u.drift.w));
		// Match the view ray, including thin layers on the far side of a gap.
		for (var i = 0; i < 16; i++) {
			let h = (f32(i) + 0.5) / 16.0;
			veil += volAt(lc * (1.0 + u.drift.w * h), h, true);
		}
		veil = 1.0 - exp(-veil * 0.55);
		// (a sky that's all cloud hides it, and the heavier the more surely)
		veil = mix(veil, 1.0, smoothstep(0.9, 1.0, u.low.x) * (0.55 + 0.45 * u.cloudDark.a));
	}
	// the light comes through all three: the low cloud stops it, the
	// middle dims it to a disc with no glare, the ice hardly touches it
	let mid = midAt(lc);
	let high = highAt(lc);
	veil = 1.0 - (1.0 - veil) * (1.0 - 0.72 * mid) * (1.0 - 0.2 * high);
	return vec4f(veil, mid, high, 1.0);
}
`;


// ---------------------------------------------------------------------------
// The cloud's picture: all three levels and the scud, lit, laid over each
// other (what's nearer hiding what's behind), as colour and how much of the
// sky behind it's in the way of. And a second picture beside it: how much
// of it lightning would light.
// ---------------------------------------------------------------------------

const CLOUD_HEAD = /* wgsl */ `
@group(1) @binding(0) var beforeT: texture_2d<f32>;
@group(1) @binding(1) var beforeFlashT: texture_2d<f32>;
@group(1) @binding(2) var probeT: texture_2d<f32>;

struct Cloud {
	@location(0) col: vec4f,
	@location(1) flash: vec4f,
}

// a number for each pixel that's as different as can be from its
// neighbours' (Jimenez's interleaved gradient noise): where along its line
// of sight each one starts, so the steps never line up into bands
fn scatter(p: vec2f) -> f32 {
	return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

// one more layer, behind what there is so far
fn under(acc: ptr<function, vec4f>, col: vec3f, a: f32) {
	*acc = vec4f((*acc).rgb + (1.0 - (*acc).a) * col * a, (*acc).a + (1.0 - (*acc).a) * a);
}
`;

// The cloud pass starts with the view geometry and ends with the
// upper layers and the blend into the previous frame.
const CLOUD_BEGIN = /* wgsl */ `
@fragment fn fs(@builtin(position) pos: vec4f) -> Cloud {
	// where this pixel is in the picture: a little off its middle, and
	// differently each frame, so that over a few frames it's all of it
	let css = (pos.xy + u.jitter.xy) / u.cbuf.xy * vec2f(u.size.x, u.cbuf.z);
	let q = vec2f(css.x + u.view.x, css.y) / u.size.w;
	let c = cloudAt(q);
	let across = max(length(dpdx(c)), length(dpdy(c)));
	gLod = log2(max(across, 1e-5) * 32.0) - 0.35;
	let at = vec2i(pos.xy);
	let before = textureLoad(beforeT, at, 0);
	let beforeFlash = textureLoad(beforeFlashT, at, 0).r;
	let veil = textureLoad(probeT, vec2i(0, 0), 0).r;

	let cloudUp = cloudHeightAt(q.y);
	let cloudLow = pow(1.0 - cloudUp, 2.6);
	// (all of it thins out into the haze at the horizon)
	let clear = smoothstep(0.01, 0.24, cloudUp);
	let gloom = u.cloudDark.a;
	let day = u.misc.y;
	let lightAt = u.light.xy;
	let lc = u.light.zw;
	let towards = exp(-pow(abs(q.x - u.lights.x) * 1.15, 2.0));
	let nearLight = exp(-distance(q, lightAt) * 4.5);
	let twilight = clamp(u.glow.r * 3.1, 0.0, 1.0);
	let lampCol = lamp();
	let farCloud = mix(mix(u.horizon.rgb, u.sunside.rgb, 0.75 * towards), u.cloudDark.rgb, 0.26 + 0.7 * gloom);
	// (the shade isn't black: it's lit by the sky, bluer by day)
	let shade = mix(u.cloudDark.rgb, u.cloudDark.rgb * 0.72 + u.zenith.rgb * 0.5, 0.45 * day * (1.0 - gloom));

	// front to back: colour so far (already weighted by how much of it
	// there is), and how much of what's behind is hidden
	var acc = vec4f(0.0);
	var lit = 0.0;
	if (clear > 0.0) {
`;

const CLOUD_END_WGSL = /* wgsl */ `
		// ---- the middle level ----
		let mid = midAt(c) * clear;
		if (mid > 0.0) {
			// paler and flatter than the low cloud, thin where it's lit
			// through and grey where it's thick; the side of a patch away
			// from the light has the rest of the patch in its way
			let toLight = lc - c;
			let mfar = length(toLight);
			let behind = midAt(c + toLight / max(mfar, 0.001) * min(mfar, 0.22));
			let midShade = clamp(0.08 + 0.3 * mid + 0.62 * behind * mix(0.6, 1.0, u.sunCol.a), 0.0, 1.0);
			var midCol = mix(u.cloudLit.rgb, u.cloudDark.rgb, midShade);
			midCol *= 0.8 + 0.32 * fbmA(c * 1.9 + u.drift.xy * 0.5, lod(1.9));
			// at either end of the day the sun's under it, and lights it from
			// below: pink and orange, most on the sun's side of the sky
			midCol += u.glow.rgb * (0.22 + 1.08 * towards) * (1.0 - 0.74 * midShade);
			midCol += lampCol * nearLight * (1.0 - 0.6 * mid) * 0.6;
			midCol = mix(midCol, farCloud, cloudLow * 0.75);
			let a = (1.0 - exp(-mid * 3.2)) * 0.92;
			lit += (1.0 - acc.a) * a * 0.3;
			under(&acc, midCol, a);
		}

		// ---- the high level ----
		let wisp = highAt(c) * (1.0 - 0.5 * cloudLow) * clear;
		// a sheet of ice across the light bends it into a ring, 22 degrees out
		let sheetIce = u.layers.z * (1.0 - u.layers.w) * (1.0 - u.misc.x);
		if (sheetIce > 0.001) {
			let ring = distance(q, lightAt) - 0.2;
			// (sharp on the inside, fading outwards)
			let halo = exp(-ring * ring / select(0.0009, 0.00006, ring < 0.0));
			acc = vec4f(acc.rgb + (1.0 - acc.a) * lampCol * halo * sheetIce * 0.13, acc.a);
		}
		if (wisp > 0.0) {
			// (ice cloud is thin: it's the colour of the light, and the sky shows through)
			var ice = mix(u.cloudLit.rgb, u.horizon.rgb, 0.2) + lampCol * nearLight * 0.5;
			// (the highest cloud is the last the sun leaves and the first it finds)
			ice += u.glow.rgb * (0.21 + 0.94 * towards) * (0.38 + 1.12 * q.y);
			under(&acc, ice, wisp * (0.52 - 0.14 * twilight));
		}
	}

	// this frame, laid into the ones before it
	var made: Cloud;
	made.col = mix(before, acc, u.cbuf.w);
	made.flash = vec4f(mix(beforeFlash, lit, u.cbuf.w));
	return made;
}
`;

// under heavy cloud, scud: ragged dark scraps, lower, so going faster
const SCUD = /* wgsl */ `
		if (gloom > 0.3) {
			let s = c * 1.12 + u.drift.xy * 2.4 + 40.0;
			let n = fbmA(s * 1.25 + 0.9 * noise2(s * 2.1, lod(1.3)).x, lod(0.78));
			let wisp = fbmB(turn(s) * 5.0, lod(5.6));
			let scud = smoothstep(0.48, 0.81, n + 0.29 * (wisp - 0.5)) * smoothstep(0.3, 0.7, gloom) * (1.0 - 0.7 * cloudLow) * clear;
			lit += (1.0 - acc.a) * scud * 0.62 * 0.2;
			under(&acc, u.cloudDark.rgb * (0.3 + 0.42 * wisp), scud * 0.78);
		}
`;

/**
 * The line of sight goes up through it from
 * its base to its top, a step at a time. At each step: how much cloud is
 * here, and how much more of it is between here and the light (a few steps
 * that way, up and out), which says how bright this bit is. What's nearer
 * hides what's behind it. So a heap has a shaded base, lit flanks on the
 * light's side, and the far side of the sky's heaps show their sides, not
 * just their undersides.
 *
 * Lightning is inside it, about half way up. What it lights is whatever's
 * between it and the eye, by as much as gets through: the cloud in front
 * of a bolt is a dark shape against the glow of the cloud round it.
 */
export const CLOUD_VOLUME = /* wgsl */ `
${COMMON}
${SHAPES}
${VOLUME}
${CLOUD_HEAD}
${CLOUD_BEGIN}
${SCUD}
		// ---- the low level ----
		if (u.low.x > 0.01) {
			let deep = u.drift.w;
			let steps = i32(u.march.x);
			let lightSteps = i32(u.march.y);
			gLod3 = log2(max(across, 1e-5) * 1.45 * u.low.w / 3.0 * ${NOISE_3D}.0) - 0.5;
			gPush0 = pushAt(c);
			gPush1 = pushAt(c * (1.0 + deep));
			let rise = 1.9 / length(vec3f(c, 1.9));
			// (how far the line of sight goes through the cloud, a step)
			let stride = deep * 1.9 / rise / f32(steps);
			// the way to the light: across by this much for the cloud's depth up
			var sunward = lc * deep;
			let slope = min(length(sunward), 2.4);
			sunward = sunward / max(length(sunward), 0.001) * slope;
			let slant = length(vec2f(slope, deep * 1.9));
			let full = smoothstep(0.9, 1.0, u.low.x);
			// How much a length of cloud stops. A sheet is thin, but as hard
			// to see through as a heap is: the shallower, the denser. And a
			// sky that's all cloud isn't seen through anywhere.
			let stops = 9.0 * (0.3 + 0.3 / max(deep, 0.05)) * (1.0 + 2.0 * full);
			let dense = mix(7.0, 13.0, gloom) * (0.3 + 0.3 / max(deep, 0.05));
			var through = 1.0;
			var col = vec3f(0.0);
			// (for lightning: how much cloud the line of sight has been
			// through on its way to half way up, and how far up it got)
			var front = 0.0;
			var reached = 1.0;
			// (each pixel starts a different way along its first step, and
			// each frame a different way again)
			let start = fract(scatter(pos.xy) + u.jitter.z);
			for (var i = 0; i < steps; i++) {
				let h = (f32(i) + start) / f32(steps);
				let p = c * (1.0 + deep * h);
				let d = volAt(p, h, true);
				if (d > 0.0001) {
					if (h < 0.5) { front += d * stride * stops; }
					// (the steps towards the light start short: what's nearest
					// shades most)
					var above = 0.0;
					for (var j = 1; j <= lightSteps; j++) {
						let t = f32(j) / f32(lightSteps);
						let hh = h + (1.0 - h) * t * t * 0.92;
						above += volAt(p + sunward * (hh - h), hh, false) * (2.0 * t - 1.0 / f32(lightSteps));
					}
					above /= f32(lightSteps);
					let depth = above * (1.0 - h) * slant * dense;
					// (light that's been round the houses still gets in where
					// the straight light doesn't: a cloud's shade is soft)
					let light = 0.57 * exp(-depth * 0.93) + 0.43 * exp(-depth * 0.18);
					// (a little of the sky's own light gets in everywhere: more
					// near the top, less down in the creases between the lumps.
					// Under heavy cloud what hangs lowest is darkest: it's the
					// furthest from where the light comes in.)
					let relief = smoothstep(0.24, 0.74, gLump);
					let ambient = (0.48 + 0.59 * relief + 0.29 * h) * (1.0 - 0.32 * gloom * full);
					var lum = mix(shade * ambient, u.cloudLit.rgb * (0.93 + 0.27 * relief), light);
					// Warm side light grazes the tops at sunrise and sunset.
					lum += u.glow.rgb * (0.16 + 0.84 * towards) * (0.045 + 2.25 * light) * (0.31 + h) * (1.0 - gloom);
					// The picture looks south, so the light's always somewhere in
					// front: where the cloud's thin on the light's side, the
					// light comes straight on through it. A silver lining,
					// brightest round the light itself.
					lum += lampCol * exp(-depth * 1.7) * (0.07 + 0.55 * nearLight) * (1.0 - 0.85 * gloom);
					let a = 1.0 - exp(-d * stride * stops);
					col += through * a * lum;
					through *= 1.0 - a;
					if (through < 0.02) {
						reached = h;
						break;
					}
				}
			}
			if (through < 0.99999) {
				var there = 1.0 - through;
				col /= max(there, 0.001);
				// (it thins out towards the horizon late, and then quickly)
				there *= 1.0 - exp(-clear * 5.0);
				// a sky that's all cloud isn't all one grey: darker where it's deeper
				if (u.low.x > 0.85) {
					let belly = fbmA(c * 0.5 + u.drift.xy * 0.8 + 9.0, lod(0.5));
					let billow = fbmB(c * 3.2 + u.drift.xy * 3.3, lod(3.2));
					col *= mix(1.0, 0.35 + 0.94 * belly + 0.32 * billow, smoothstep(0.85, 1.0, u.low.x));
				}
				// thin cloud near the light glows with it
				col += u.glow.rgb * 0.3 * towards * (1.0 - 0.7 * there);
				// (not through a storm's worth of it, though)
				col += lampCol * nearLight * (1.0 - there * 0.75) * (1.0 - veil * 0.5) * 0.85 * (1.0 - 0.85 * gloom);
				// and far cloud goes the colour of the far sky
				col = mix(col, farCloud, min(0.88, cloudLow * 1.15));
				// Lightning is inside it, about half way up, and what shows of
				// it is what gets out through the cloud in front: a lot where
				// that's thin, and still some where it's thick (light finds its
				// way round inside a cloud). Where the line of sight was
				// stopped short of half way, the rest is taken to be as
				// thick as what it came through.
				front *= 0.5 / clamp(reached, 0.04, 0.5);
				lit += (1.0 - acc.a) * there * (0.1 + 0.9 * exp(-front * 0.3));
				under(&acc, col, there);
			}
		}
${CLOUD_END_WGSL}
`;

// ---------------------------------------------------------------------------
// Rays. For each bit of the picture: of the way from there to the light,
// how much is open sky. Where that's all of it the air between is lit, and
// where there's cloud in the way it's in the cloud's shadow, which is all a
// shaft of light is.
// ---------------------------------------------------------------------------

export const RAYS = /* wgsl */ `
${COMMON}
@group(1) @binding(0) var cloudT: texture_2d<f32>;
const TAPS = 24;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let css = pos.xy / u.rays.xy * vec2f(u.size.x, u.rays.z);
	let q = vec2f(css.x + u.view.x, css.y) / u.size.w;
	let toLight = u.light.xy - q;
	let far = length(toLight);
	let hop = toLight / max(far, 0.0001) * min(far, 1.1) / f32(TAPS);
	// (window-heights to where that is in the cloud's picture)
	let scale = u.size.w / vec2f(u.size.x, u.cbuf.z);
	let shift = vec2f(u.view.x / u.size.x, 0.0);
	let start = fract(52.9829189 * fract(dot(pos.xy, vec2f(0.06711056, 0.00583715))));
	var open = 0.0;
	var total = 0.0;
	for (var i = 0; i < TAPS; i++) {
		let t = (f32(i) + start);
		let uv = (q + hop * t) * scale - shift;
		// (under where the cloud ends there's none)
		let cloud = select(0.0, textureSampleLevel(cloudT, clampS, uv, 0.0).a, uv.y < 1.0 && uv.y > 0.0);
		// (what's nearest counts most: a shadow's sharpest by the thing that casts it)
		let w = 1.0 - 0.55 * t / f32(TAPS);
		open += w * (1.0 - cloud);
		total += w;
	}
	return vec4f(open / total);
}
`;

// ---------------------------------------------------------------------------
// Everything else, at the canvas's full size, with the cloud laid in.
// ---------------------------------------------------------------------------

// The catalogue as instanced quads. Draw only the few pixels each star
// touches. The sky shader then sees their summed radiance through exactly
// the same cloud, haze and moonlight as the diffuse glow of the galaxy.
export const STARLIGHT = /* wgsl */ `
${COMMON}
struct Star {
	@builtin(position) pos: vec4f,
	@location(0) delta: vec2f,
	@location(1) light: vec3f,
	@location(2) shape: vec2f,
}
@vertex fn starVertex(@builtin(vertex_index) i: u32, @location(0) point: vec4f, @location(1) tint: vec4f) -> Star {
	let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
	let scale = u.view.y;
	let place = vec2f(point.x * max(u.size.w, u.size.z * 0.5) + u.size.z * 0.5 - u.view.x, point.y * u.size.w);
	let extent = 2.0 + 10.0 * min(1.0, point.w);
	let d = corner * extent;
	let phase = tint.a;
	let t = u.view.z * (1.7 + phase * 0.63);
	let air = 0.08 + 0.25 * point.y * point.y + 0.12 * u.drift.z;
	let scintillation = 1.0 + air * (sin(t + phase) * 0.6 + sin(t * 1.71 + phase * 3.0) * 0.4);
	// Convolve with the footprint of a pixel so subpixel centres stay sharp
	// without popping in and out on lower resolution canvases.
	let variance = point.z * point.z + 0.0833 / (scale * scale);
	var v: Star;
	v.pos = vec4f(((place + d) * scale / u.march.zw - 0.5) * vec2f(2.0, -2.0), 0.0, 1.0);
	v.delta = d;
	v.light = tint.rgb * point.w * scintillation;
	v.shape = vec2f(variance, point.w);
	return v;
}
@fragment fn starFragment(v: Star) -> @location(0) vec4f {
	let r2 = dot(v.delta, v.delta);
	let core = exp(-0.5 * r2 / v.shape.x) * (0.24 / v.shape.x);
	let wing = 1.0 / (1.0 + 0.25 * r2);
	let halo = v.shape.y * (0.045 * wing * wing + 0.004 * exp(-0.035 * r2));
	return vec4f(v.light * (core + halo), 1.0);
}
`;

export const COMPOSITE = /* wgsl */ `
${COMMON}
@group(1) @binding(0) var cloudT: texture_2d<f32>;
@group(1) @binding(1) var flashT: texture_2d<f32>;
@group(1) @binding(2) var probeT: texture_2d<f32>;
@group(1) @binding(3) var raysT: texture_2d<f32>;
@group(1) @binding(4) var starT: texture_2d<f32>;

fn hash(p: vec2f) -> f32 {
	var q = fract(vec3f(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
// Unresolved stars in a broad band split by a ragged lane of dust.
// This is fixed in the star field, independent of the wind.
fn galaxy(p: vec2f) -> vec3f {
	let plane = p.y + 0.64 * p.x - 0.31;
	let uv = vec2f(p.x - 0.64 * p.y, plane);
	let warp = textureSampleLevel(texA, noiseS, uv * vec2f(0.10, 0.23) + 0.17, 0.0).rg - 0.5;
	let st = uv + 0.085 * warp;
	let knot = textureSampleLevel(texA, noiseS, st * vec2f(0.28, 0.56), 0.0);
	let fine = textureSampleLevel(texA, noiseS, st * 2.4, 0.0);
	let grain = textureSampleLevel(texA, noiseS, st * 6.9, 0.0).b;
	let dust = st.y + 0.07 * (knot.g - 0.5) + 0.022 * (fine.r - 0.5);
	let lane = exp(-dust * dust * 480.0) * smoothstep(0.18, 0.64, knot.r + 0.38 * (fine.g - 0.5));
	let band = exp(-st.y * st.y * 23.0);
	let wisps = 0.48 * warp.x + 0.74 * knot.r + 0.4 * (fine.r - 0.5) + 0.28 * (grain - 0.5);
	let light = band * (0.14 + pow(max(0.0, wisps + 0.12), 2.0)) * (1.0 - 0.92 * lane);
	return mix(vec3f(0.009, 0.036, 0.105), vec3f(0.104, 0.054, 0.093), band * knot.g) * light;
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	var px = pos.xy / u.view.y;
	let own = px;
	// (the sky's drawn in the window's coordinates, and the canvas can start
	// left of the window: under the iPhone Duo's side rail)
	px.x += u.view.x;
	let q = px / u.size.w;
	let cover = u.cloudLit.a;
	let fog = u.fogCol.a;
	let day = u.misc.y;
	let sun = u.lights.xy;
	let moon = u.lights.zw;
	let lightAt = u.light.xy;
	let grain = (hash(pos.xy) - 0.5) / 255.0 * 1.6;
	let veil = select(0.0, textureLoad(probeT, vec2i(0, 0), 0).r, u.jitter.w > 0.5);
	let sunShows = u.zenith.a * (1.0 - veil * 0.98);
	let moonShows = u.horizon.a * (1.0 - veil * 0.95);
	let up = heightAt(q.y);
	let low = pow(1.0 - up, 3.0);
	let clear = smoothstep(0.01, 0.24, cloudHeightAt(q.y));

	// ---- under the horizon: the far haze, whatever colour that is ----
	// (Where the cloud thins out above that, what's behind it is the sky,
	// if the sky has any gaps in it; under a sky that's all cloud it's
	// more cloud, too far off to make out, which is the haze's colour.)
	let below = max(smoothstep(HORIZON * 0.8, HORIZON * 1.1, q.y), (1.0 - clear) * smoothstep(0.55, 0.95, cover));
	let haze = mix(u.horizon.rgb, mix(u.cloudDark.rgb, u.cloudLit.rgb, 0.3), cover);
	var col = haze;

	// (most of a wide window's canvas is under the horizon, and all of that
	// is one colour: none of what follows is worked out for it)
	if (below < 1.0) {
		// ---- the air ----
		col = mix(u.zenith.rgb, u.horizon.rgb, pow(1.0 - up, 2.4));
		// the horizon under the sun, at either end of the day
		let towards = exp(-pow(abs(q.x - sun.x) * 1.15, 2.0));
		col = mix(col, u.sunside.rgb, towards * pow(1.0 - up, 4.0) * 0.94);
		// The long path through the air reddens the last light; above
		// it is a cool blue shadow, even on the sunward side.
		let twilight = clamp(u.glow.r * 3.1, 0.0, 1.0);
		let dusk = mix(vec3f(0.076, 0.021, 0.17), vec3f(0.42, 0.055, 0.084), towards);
		col = mix(col, dusk, twilight * exp(-pow(abs(q.y - 0.53) * 4.2, 2.0)) * 0.66);
		col += u.glow.rgb * exp(-distance(q, sun) * 3.6) * 3.5;
		// Skyglow from the town below the horizon.
		col += vec3f(0.026, 0.009, 0.012) * u.glow.a * low * (1.0 - cover);
		// (under a sky that's all cloud, what's behind the far cloud is more
		// cloud: no blue shows through the thin places low down. And where
		// it's the low cloud that's all of the sky, there's no way through
		// it anywhere, for the sky or anything in it.)
		let lid = smoothstep(0.9, 1.0, u.low.x);
		col = mix(col, haze, max(lid, smoothstep(0.55, 0.95, cover) * (1.0 - smoothstep(0.05, 0.45, cloudHeightAt(q.y)))));

		// ---- the cloud, and how much of what's behind it it hides ----
		var cloud = vec4f(0.0);
		var lit = 0.0;
		let cloudUV = own / vec2f(u.size.x, u.cbuf.z);
		if (u.jitter.w > 0.5 && cloudUV.y < 1.0) {
			cloud = textureSampleLevel(cloudT, clampS, cloudUV, 0.0);
			if (u.misc.w > 0.0) { lit = textureSampleLevel(flashT, clampS, cloudUV, 0.0).r; }
		}
		let open = 1.0 - cloud.a;
		let showing = open * (1.0 - lid);

		// ---- stars ----
		let moonDist = distance(q, moon);
		let moonR = 0.021;
		if (u.glow.a > 0.01) {
			// (it doesn't take much cloud to put a star out)
			let moonlight = u.horizon.a * u.sunside.a;
			let seen = u.glow.a * showing * (1.0 - smoothstep(0.36, 1.0, q.y)) * (1.0 - fog)
				* (1.0 - 0.9 * moonlight * exp(-moonDist * 3.8)) * smoothstep(moonR, moonR * 1.3, moonDist);
			if (seen > 0.001 && u.march.z > 1.0) {
				let sky = vec2f((px.x - 0.5 * u.size.z) / max(u.size.w, 0.5 * u.size.z), q.y);
				let milky = galaxy(sky) * (1.0 - 0.68 * moonlight);
				let veilDust = 1.0 - 0.52 * exp(-abs(sky.y + 0.64 * sky.x - 0.31) * 27.0);
				col += (textureLoad(starT, vec2i(pos.xy), 0).rgb * veilDust + milky * seen) * seen;
			}
			// a meteor: bright at the head, the trail fading behind it
			if (u.misc.z >= 0.0) {
				let head = mix(u.meteor.xy, u.meteor.zw, u.misc.z);
				let along = normalize(u.meteor.zw - u.meteor.xy);
				let rel = q - head;
				let back = -dot(rel, along);
				let off = length(rel + along * clamp(back, 0.0, 0.16));
				let trail = exp(-off * off / 0.0000035) * exp(-max(back, 0.0) * 26.0);
				col += vec3f(0.9, 0.95, 1.0) * trail * sin(PI * u.misc.z) * 1.6 * u.glow.a * showing;
			}
		}

		// ---- the moon ----
		if (u.horizon.a > 0.01) {
			let m = (q - moon) / moonR;
			let r2 = dot(m, m);
			let disc = 1.0 - smoothstep(0.92, 1.04, r2);
			if (disc > 0.0) {
				let n = vec3f(m.x, -m.y, sqrt(max(0.0, 1.0 - r2)));
				// lit from the sun's side, by as much as its phase
				var side = sun - moon;
				side = normalize(vec2f(side.x, -side.y));
				let inc = acos(clamp(2.0 * u.sunside.a - 1.0, -1.0, 1.0));
				let l = vec3f(side * sin(inc), cos(inc));
				// (the moon's dust throws light back the way it came: it's
				// nearly as bright at the limb as in the middle)
				let shone = pow(smoothstep(-0.02, 0.22, dot(n, l)), 0.75);
				// its seas, and the rays round its youngest craters
				let seas = textureSampleLevel(texA, noiseS, (m * 1.7 + 4.0) / 32.0, 1.0);
				let ground = mix(0.62, 1.0, smoothstep(0.38, 0.62, seas.r)) * (0.94 + 0.12 * seas.g);
				let face = vec3f(1.0, 0.975, 0.93) * (shone * ground + 0.018);
				// by day it's as pale as the sky lets it be
				col = mix(col, col * (1.0 - 0.6 * (1.0 - day)), disc * showing);
				col += face * disc * mix(1.0, 0.42, day) * showing * u.horizon.a;
			}
			var glare = u.sunside.a * (0.36 * exp(-moonDist * 34.0) + 0.047 * exp(-moonDist * 6.2));
			// haze spreads it
			glare += u.sunside.a * (fog + veil * 0.6) * 0.16 * exp(-moonDist * 3.2);
			col += vec3f(0.49, 0.68, 1.0) * glare * moonShows * (1.0 - day);
		}

		// ---- the cloud itself ----
		col = col * open + cloud.rgb;
		// lightning lights it from inside: brightest round where the bolt
		// left it, and all of it a little
		if (u.misc.w > 0.0) {
			let fd = distance(q, u.flash.xy);
			col += FLASH_COL * lit * u.misc.w * (0.16 + 0.95 * exp(-fd * 1.7) + 0.5 * exp(-fd * 6.0));
		}

		// ---- shafts of light: the air between here and the light, where
		// there's nothing in the light's way ----
		var shafts = 1.0;
		if (u.rays.w > 0.0) {
			let open2 = textureSampleLevel(raysT, clampS, own / vec2f(u.size.x, u.rays.z), 0.0).r;
			let d = distance(q, lightAt);
			shafts = mix(1.0, open2, min(1.0, u.rays.w * 1.6));
			col += lamp() * u.rays.w * (open2 * open2 - 0.35) * (0.19 * exp(-d * 1.6) + 0.1 * exp(-d * 5.0)) * (1.0 - 0.5 * cloud.a);
		}

		// ---- the sun ----
		if (u.zenith.a > 0.001) {
			let d = distance(q, sun);
			let r = 0.013;
			let disc = 1.0 - smoothstep(r * 0.85, r * 1.2, d);
			let glare = 2.4 * exp(-d * 48.0) + 0.7 * exp(-d * 13.0) + 0.22 * exp(-d * 3.6);
			// Local transmission breaks up the limb behind passing wisps.
			let beam = smoothstep(0.02, 0.64, showing) * (1.0 - fog);
			col += u.sunCol.rgb * (disc * 5.0 * beam * u.zenith.a +
				glare * mix(sunShows, u.zenith.a * beam, 0.42) * mix(0.5, 1.0, shafts) * (0.3 + 0.7 * beam));
			col += u.glow.rgb * exp(-d * 4.2) * (1.0 - 0.88 * u.cloudDark.a) * (0.32 + showing);
		}

		// Distant rain is a moving curtain of spray. Trace the slant
		// back to the cloud base; shear and streak the mist as it falls.
		if (u.flash.z > 0.001) {
			let fall = q.x - u.flash.w * q.y + u.drift.x * 0.58;
			let bank = textureSampleLevel(texA, noiseS, vec2f(fall * 4.7, q.y * 1.85 + u.drift.y) / 32.0, 0.0).rg;
			let streak = textureSampleLevel(texA, noiseS, vec2f(38.0 * fall + 0.65 * bank.x, 2.8 * q.y - u.view.z * 0.21) / 32.0, 0.0).r;
			let density = smoothstep(0.16, 0.95, 0.74 * bank.y + 0.26 * streak);
			let mist = min(1.0, u.flash.z * 0.72) * (0.12 + 0.62 * density) * smoothstep(0.13, 0.9, q.y);
			let silver = mix(vec3f(0.032, 0.052, 0.1), vec3f(0.32, 0.41, 0.5), day);
			let bounce = FLASH_COL * u.misc.w * exp(-distance(q, u.flash.xy) * 1.7);
			col = mix(col, silver + bounce, mist);
		}

		col = mix(col, haze, below);
	}

	// ---- fog ----
	if (fog > 0.0) {
		let banks = textureSampleLevel(texA, noiseS, (vec2f(q.x * 1.4 + u.drift.x * 2.0, q.y * 3.2) + u.view.z * 0.008) / 32.0, 0.0).r;
		let f = fog * (0.62 + 0.38 * low) * (0.82 + 0.36 * banks);
		// whatever light there is spreads through it
		let d = distance(q, lightAt);
		let fogCol = u.fogCol.rgb + mix(u.sunCol.rgb * sunShows, MOON_COL * moonShows * u.sunside.a * 0.4, u.sunCol.a)
			* (0.3 * exp(-d * 2.4) + 0.25 * exp(-d * 9.0)) * fog;
		col = mix(col, fogCol, clamp(f, 0.0, 1.0));
	}

	// a soft shoulder instead of clipping, then onto the screen
	col = min(col, vec3f(0.75)) + 0.25 * (1.0 - exp(-max(col - 0.75, vec3f(0.0)) / 0.25));
	col = max(col, vec3f(0.0));
	col = select(12.92 * col, 1.055 * pow(col, vec3f(1.0 / 2.4)) - 0.055, col > vec3f(0.0031308));
	// (grain, a level's worth, or the night's long gradients band)
	return vec4f(col + grain, 1.0);
}
`;
