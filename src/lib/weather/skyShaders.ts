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
//             only covers the part of it cloud is ever in (CLOUD_FLAT at
//             medium, CLOUD_VOLUME at high). Each frame looks at a slightly
//             different spot inside every pixel and a slightly different
//             set of depths along the line of sight, and is laid over the
//             frames before it, so what's on screen is a few dozen frames'
//             worth of looking.
//   rays      At high: how much open sky there is between each bit of the
//             picture and the light, which is where the shafts of light
//             under broken cloud come from (RAYS).
//   the rest  Air, stars, moon, sun, haze and fog are cheap and want to be
//             sharp: they're drawn at the canvas's full size, with the cloud
//             laid in (COMPOSITE).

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
	let shape = clamp((smooth3 - (lumps - 1.0)) / (2.0 - lumps), 0.0, 1.0);
	textureStore(dst, id, vec4f(
		// (...and spread about the middle, as the 2D noise is: it's swapped
		// in for part of that)
		clamp(0.5 + (shape - 0.67) * 1.2, 0.0, 1.0),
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
	flash: vec4f,     // lightning: where in the picture
	march: vec4f,     // steps up through the low cloud, and steps towards the light from each
}
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var noiseS: sampler;
@group(0) @binding(2) var texA: texture_2d<f32>;
@group(0) @binding(3) var texC: texture_2d<f32>;
@group(0) @binding(4) var tex3: texture_3d<f32>;
@group(0) @binding(5) var clampS: sampler;

const PI = 3.14159265;
const HORIZON = 1.04;
// The cloud doesn't go all the way down to it: it's thinned out to nothing
// by here (of the window's height, from its top), and under that there's
// open sky to the horizon. A page's worth of cloud is a lot of cloud.
const CLOUD_END = 0.8;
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
	return pow(max(0.0, 1.0 - y / CLOUD_END), 1.0 / 0.72);
}
// where a point of the picture meets the cloud layer (skyFrame.ts has this too)
fn cloudAt(q: vec2f) -> vec2f {
	// (the top of the picture is well up the sky, not straight overhead:
	// right overhead a flat layer is all one stretched-out patch)
	let el = max(cloudHeightAt(q.y), 0.02) * PI * 0.36;
	// (not the whole width of sky the sun and moon are placed across: a
	// flat layer seen that wide bends into arcs at the top of the picture)
	let span = radians(50.0) * clamp(u.size.z / u.size.w / 1.6, 0.45, 1.25);
	let az = (q.x * u.size.w / u.size.z - 0.5) * 2.0 * span;
	return vec2f(sin(az), cos(az)) * (cos(el) / (sin(el) + 0.16) * 1.9);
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
	let w = c + u.drift.xy;
	return vec2f(w.x * (1.0 - 0.22 * u.drift.z), w.y);
}
// (shapes change as they go: a second lot of noise, blowing through the
// first a little faster, pushes them about)
fn pushAt(c: vec2f) -> vec2f {
	return noise2(blown(c) * 0.55 + u.drift.xy * 0.3 + 3.1, lod(0.55)) - 0.5;
}
// where the cloud's edge is in the noise, for how much of the sky is cloud
fn edgeOf(cover: f32) -> f32 {
	return mix(0.72, 0.12, cover * cover * (3.0 - 2.0 * cover) * 0.5 + cover * 0.5);
}

// How much low cloud there is at a point of its layer, 0 to 1, as a flat
// thing. What kind it is is a matter of degree: how heaped its shapes are,
// how sharp its edges, how big its masses (u.low). \`fine\` is all of its
// shape; without, it's only where its masses are, which is all the light
// needs to know on its way through.
fn lowAt(c: vec2f, push: vec2f, fine: bool) -> f32 {
	let cover = u.low.x;
	let at = blown(c) * 1.45 * u.low.w + push * 1.3;
	let masses = textureSampleLevel(texC, noiseS, at / 64.0, lod(0.725 * u.low.w)).r;
	var n = (0.75 * masses + 0.109375) / 0.96875;
	if (fine) {
		let small = textureSampleLevel(texA, noiseS, at / 16.0, lod(2.9 * u.low.w)).ba;
		n = (0.75 * masses + 0.21875 * mix(small.x, small.y * 1.17, 0.7 * u.low.y)) / 0.96875;
		// (the edges are eaten into by finer stuff, as a real cloud's are: a
		// heap's more than a sheet's, and more the harder it's blowing)
		n -= (0.03 + 0.045 * u.low.y + 0.05 * u.drift.z) *
			(fbmA(at * 4.7 + u.drift.xy * 0.6, lod(6.8 * u.low.w)) - 0.5) * 2.0;
	}
	let edge = edgeOf(cover);
	let d = smoothstep(edge, edge + mix(0.2, 0.46, cover) * u.low.z, n);
	// (a sky that's all cloud has no holes in it, only thinner places)
	return max(d, smoothstep(0.9, 1.0, cover) * (0.5 + 0.3 * n));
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
		let heaps = fbmB(turn(m) * 1.55 + push * 1.5 + 13.0, lod(2.95));
		n = mix(n, n * 0.52 + heaps * 0.48, u.layers.y);
		soft = mix(soft, 0.17, u.layers.y);
	}
	let edge = mix(0.72, 0.2, u.layers.x) + 0.03 * u.layers.y;
	let d = smoothstep(edge, edge + soft, n);
	return max(d, smoothstep(0.9, 1.0, u.layers.x) * (1.0 - u.layers.y) * 0.7);
}

// The high level: ice. A thin sheet (cirrostratus), or the sheet combed
// into streaks by the wind up there (cirrus: longer the harder it blows),
// or broken into grains (cirrocumulus).
fn highAt(c: vec2f) -> f32 {
	if (u.layers.z < 0.01) { return 0.0; }
	let h = c * 0.9 + u.drift.xy * 0.3 + 17.0;
	let edge = mix(0.8, 0.08, u.layers.z);
	let sheet = smoothstep(edge, edge + 0.42, fbmA(h * 0.5, lod(0.45)));
	var kind = 0.72;
	if (u.layers.w > 0.01) {
		let pull = 1.9 * (1.0 + 0.9 * u.drift.z);
		let n = fbmB(vec2f(h.x * 0.5 + h.y * 0.3, h.y * pull - h.x * 0.4) + 1.8 * noise2(h * 0.7, lod(0.63)).x,
		             lod(0.9 * pull));
		kind = mix(kind, smoothstep(0.4, 0.9, n) * 1.25, u.layers.w);
	}
	if (u.misc.x > 0.01) {
		var g = turn(h) * 9.0;
		g += 0.8 * (noise2(h * 3.1 + 2.0, lod(2.8)) - 0.5);
		let t = vec2f(1.6 * g.x - 1.2 * g.y, 1.2 * g.x + 1.6 * g.y) * 0.93 + 4.0;
		let grains = 0.6 * noise2(g, lod(8.1)).x + 0.4 * noise2(t, lod(15.0)).y;
		kind = mix(kind, smoothstep(0.4, 0.62, grains), u.misc.x);
	}
	return clamp(sheet * kind, 0.0, 1.0);
}
`;

/**
 * Cloud with depth, for the high quality: how much of the low cloud there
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
	let at = blown(p) * 1.45 * u.low.w + mix(gPush0, gPush1, h) * 1.3;
	let coarse = textureSampleLevel(texC, noiseS, at / 64.0, lod(0.725 * u.low.w));
	let full = smoothstep(0.9, 1.0, cover);
	// each heap to its own height (a sheet's all one height, and so is a
	// sky that's all cloud, whatever it's made of)
	let top = mix(1.0, 0.55 + 0.45 * smoothstep(0.25, 0.75, coarse.a), puff * (1.0 - full));
	let hn = h / top;
	// (a heap's sides are seen as well as its base, the more the further
	// off it is: for as much sky to show between them as between flat
	// shapes, there's a little less of each)
	let edge = edgeOf(cover) + 0.04 * puff;
	// (narrower the higher: slowly at first, so there's a body to it, then
	// rounding over into a dome)
	let lift = puff * (0.03 * hn + 0.2 * hn * hn);
	// (a heap has an edge: it's the eye's way through it that makes that
	// soft. A sheet thins out.)
	let width = mix(0.17, 0.36, cover) * u.low.z * mix(1.0, 0.36, puff);
	// What the 3D noise does to the shape: lumps (a sheet's a little lumpy;
	// a heap is all lumps), and finer wear at the edges (a heap's more than
	// a sheet's, the top of it more than its flat base, and more the harder
	// it's blowing).
	let lumpy = mix(0.16, 0.42, puff);
	let worn = 0.03 + 0.12 * puff * smoothstep(0.05, 0.5, hn) + 0.05 * u.drift.z;
	// (nowhere near a cloud: no noise could make one of it)
	if (hn >= 1.0 || (coarse.r + lumpy * 0.5 + worn < edge + lift && full <= 0.0)) { return 0.0; }

	// the 3D noise, at the scale of the cloud's shapes, drifted up through
	// slowly (which is how a cloud changes as it goes)
	let y = h * u.drift.w * 1.9 * 1.45 * u.low.w;
	let at3 = vec3f(at.x, y + u.view.z * 0.006, at.y) / 3.0;
	let noise = textureSampleLevel(tex3, noiseS, at3, max(0.0, gLod3));
	let lumps = noise.r;
	var n = coarse.r + lumpy * (lumps - 0.5);
	if (fine) {
		// billows eating in from above (a cauliflower's), wisps trailing below
		let wear = textureSampleLevel(tex3, noiseS, at3 * 4.3 + vec3f(0.0, u.view.z * 0.011, 0.0), max(0.0, gLod3 + 2.1)).gb;
		let billows = 0.65 * wear.x + 0.35 * wear.y;
		n -= worn * (mix(billows, 1.0 - billows, smoothstep(0.1, 0.4, hn)) - 0.5) * 2.0;
		gLump = lumps;
	}
	var d = smoothstep(edge + lift, edge + lift + width, n);
	// A sky that's all cloud has no holes in it, only thinner places. And no
	// flat base: the underside of it hangs down in pouches, the lower and
	// the more of them the heavier the cloud is.
	d = max(d, full * (0.4 + 0.5 * smoothstep(0.25, 0.7, n)) * (1.0 - 0.8 * h));
	let base = full * (0.12 + 0.3 * u.cloudDark.a) * (1.0 - smoothstep(0.32, 0.72, noise.a));
	// (a heap's base is flat; and every top is rounded)
	return d * smoothstep(base, base + 0.06, h) * (1.0 - smoothstep(0.8, 1.0, hn));
}
`;

// ---------------------------------------------------------------------------
// How much cloud is in the way of the light itself: the same all over the
// picture, so it's worked out once a frame, into a picture of one pixel.
// ---------------------------------------------------------------------------

const probe = (volumetric: boolean) => /* wgsl */ `
${COMMON}
${SHAPES}
${volumetric ? VOLUME : ""}
@fragment fn fs() -> @location(0) vec4f {
	gLod = 1.0;
	let lc = u.light.zw;
	var veil = 0.0;
	if (u.low.x > 0.01) {
${
	volumetric
		? `		gLod3 = 1.0;
		gPush0 = pushAt(lc);
		gPush1 = pushAt(lc * (1.0 + u.drift.w));
		veil = max(volAt(lc * (1.0 + u.drift.w * 0.25), 0.25, false), volAt(lc * (1.0 + u.drift.w * 0.6), 0.6, false));`
		: `		veil = lowAt(lc, pushAt(lc), false);`
}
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
export const PROBE_FLAT = probe(false);
export const PROBE_VOLUME = probe(true);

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

// what's the same whichever way the low cloud is drawn: the picture's
// geometry at the top, the other levels and the laying-over at the bottom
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
	let cloudLow = pow(1.0 - cloudUp, 3.0);
	// (all of it thins out into the haze at the horizon)
	let clear = smoothstep(0.01, 0.2, cloudUp);
	let gloom = u.cloudDark.a;
	let day = u.misc.y;
	let lightAt = u.light.xy;
	let lc = u.light.zw;
	let towards = exp(-pow((q.x - u.lights.x) * 1.15, 2.0));
	let nearLight = exp(-distance(q, lightAt) * 3.6);
	let lampCol = lamp();
	let farCloud = mix(u.horizon.rgb, u.cloudDark.rgb, 0.5 + 0.5 * gloom);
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
			var midCol = mix(u.cloudLit.rgb, mix(u.cloudDark.rgb, u.cloudLit.rgb, 0.22), midShade);
			// at either end of the day the sun's under it, and lights it from
			// below: pink and orange, most on the sun's side of the sky
			midCol += u.glow.rgb * (0.45 + 0.55 * towards) * (1.0 - 0.45 * mid);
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
		if (sheetIce > 0.05) {
			let ring = distance(q, lightAt) - 0.2;
			// (sharp on the inside, fading outwards)
			let halo = exp(-ring * ring / select(0.0009, 0.00006, ring < 0.0));
			acc = vec4f(acc.rgb + (1.0 - acc.a) * lampCol * halo * sheetIce * 0.13, acc.a);
		}
		if (wisp > 0.0) {
			// (ice cloud is thin: it's the colour of the light, and the sky shows through)
			var ice = mix(u.cloudLit.rgb, u.horizon.rgb, 0.2) + lampCol * nearLight * 0.5;
			// (the highest cloud is the last the sun leaves and the first it finds)
			ice += u.glow.rgb * (0.65 + 0.35 * towards);
			under(&acc, ice, wisp * 0.62);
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
			let s = c * 0.62 + u.drift.xy * 2.4 + 40.0;
			let n = fbmA(s * 1.25 + 0.9 * noise2(s * 2.1, lod(1.3)).x, lod(0.78));
			let scud = smoothstep(0.5, 0.8, n) * smoothstep(0.3, 0.7, gloom) * (1.0 - 0.7 * cloudLow) * clear;
			lit += (1.0 - acc.a) * scud * 0.62 * 0.2;
			under(&acc, u.cloudDark.rgb * 0.6, scud * 0.62);
		}
`;

/**
 * Medium: the low cloud is a flat shape, lit by following the light a few
 * steps through it, with the look of depth: the same cloud a little higher
 * up is the same shapes seen a little further off, and where that shows
 * past the edge of the base it's the cloud's side, in the light.
 */
export const CLOUD_FLAT = /* wgsl */ `
${COMMON}
${SHAPES}
${CLOUD_HEAD}
const STEPS = 4;
${CLOUD_BEGIN}
${SCUD}
		// ---- the low level ----
		if (u.low.x > 0.01) {
			let push = pushAt(c);
			let there = lowAt(c, push, true) * clear;
			if (there > 0.0) {
				// more cloud between here and the light: darker. A few steps
				// that way, short ones first, adding up what's passed through.
				let toLight = lc - c;
				let far = length(toLight);
				let hop = toLight / max(far, 0.001) * min(far, 0.5);
				var thick = 0.0;
				for (var i = 1; i <= STEPS; i++) {
					let t = f32(i) / f32(STEPS);
					thick += lowAt(c + hop * t * t, push, false);
				}
				thick /= f32(STEPS);
				// what gets through the cloud between here and the light...
				var light = exp(-thick * mix(2.3, 3.6, gloom));
				// ...and through this bit of it: we're underneath, so the thick
				// middle of a cloud is its dark belly, and its thin edges are
				// lit right through
				light *= mix(1.0, 0.4, there * there);
				light = mix(1.0, light, smoothstep(0.0, 0.5, there));
				var col = mix(shade, u.cloudLit.rgb, light);
				// (soft at the edges: a cloud thins out, it doesn't stop)
				var solid = 1.0 - exp(-there * 5.0);
				if (u.low.y > 0.3) {
					let top = lowAt(c * (1.0 + 0.16 * u.low.y), push, false) * clear;
					let flank = (1.0 - exp(-top * 5.0)) * (1.0 - solid);
					let flankCol = mix(shade, u.cloudLit.rgb, 0.55 + 0.45 * exp(-thick * 2.0));
					col *= mix(1.0, 0.84, there * u.low.y);
					let both = solid + flank;
					col = (col * solid + flankCol * flank) / max(both, 0.001);
					solid = both;
				}
				// a sky that's all cloud isn't all one grey: darker where it's deeper
				if (u.low.x > 0.85) {
					let belly = fbmA(c * 0.5 + u.drift.xy * 0.8 + 9.0, lod(0.5));
					col *= mix(1.0, 0.66 + 0.62 * belly, smoothstep(0.85, 1.0, u.low.x));
				}
				// thin cloud near the light glows with it
				col += u.glow.rgb * 0.3 * towards * (1.0 - 0.7 * there);
				// (not through a storm's worth of it, though)
				col += lampCol * nearLight * (1.0 - there * 0.75) * (1.0 - veil * 0.5) * 0.85 * (1.0 - 0.85 * gloom);
				// and far cloud goes the colour of the far sky
				col = mix(col, farCloud, cloudLow * 0.7);
				// (lightning lights it from inside: the thin parts more than the thick)
				lit += (1.0 - acc.a) * solid * (1.0 - 0.55 * thick) * (0.55 + 0.45 * fbmB(c * 2.3 + u.drift.xy, lod(2.3)));
				under(&acc, col, solid);
			}
		}
${CLOUD_END_WGSL}
`;

/**
 * High: the low cloud has depth. The line of sight goes up through it from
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
			let rise = sin(max(cloudUp, 0.02) * PI * 0.36);
			// (how far the line of sight goes through the cloud, a step)
			let stride = deep * 1.9 / (rise + 0.16) / f32(steps);
			// the way to the light: across by this much for the cloud's depth up
			var sunward = lc * deep;
			let slope = min(length(sunward), 1.6);
			sunward = sunward / max(length(sunward), 0.001) * slope;
			let slant = sqrt(1.0 + slope * slope);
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
				if (d > 0.01) {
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
					let depth = above * (1.0 - h) * slant * deep * dense;
					// (light that's been round the houses still gets in where
					// the straight light doesn't: a cloud's shade is soft)
					let light = 0.72 * exp(-depth) + 0.28 * exp(-depth * 0.22);
					// (a little of the sky's own light gets in everywhere: more
					// near the top, less down in the creases between the lumps.
					// Under heavy cloud what hangs lowest is darkest: it's the
					// furthest from where the light comes in.)
					var lum = mix(shade, u.cloudLit.rgb * 1.08, light) * mix(0.84 - 0.34 * gloom * full, 1.0, smoothstep(0.0, 0.5 + 0.5 * (1.0 - full), h))
						* mix(1.0, 0.8 + 0.28 * smoothstep(0.3, 0.7, gLump), u.low.y);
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
			if (through < 1.0) {
				var there = 1.0 - through;
				col /= max(there, 0.001);
				// (it thins out towards the horizon late, and then quickly)
				there *= 1.0 - exp(-clear * 5.0);
				// a sky that's all cloud isn't all one grey: darker where it's deeper
				if (u.low.x > 0.85) {
					let belly = fbmA(c * 0.5 + u.drift.xy * 0.8 + 9.0, lod(0.5));
					col *= mix(1.0, 0.7 + 0.55 * belly, smoothstep(0.85, 1.0, u.low.x));
				}
				// thin cloud near the light glows with it
				col += u.glow.rgb * 0.3 * towards * (1.0 - 0.7 * there);
				// (not through a storm's worth of it, though)
				col += lampCol * nearLight * (1.0 - there * 0.75) * (1.0 - veil * 0.5) * 0.85 * (1.0 - 0.85 * gloom);
				// and far cloud goes the colour of the far sky
				col = mix(col, farCloud, cloudLow * 0.7);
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

export const COMPOSITE = /* wgsl */ `
${COMMON}
@group(1) @binding(0) var cloudT: texture_2d<f32>;
@group(1) @binding(1) var flashT: texture_2d<f32>;
@group(1) @binding(2) var probeT: texture_2d<f32>;
@group(1) @binding(3) var raysT: texture_2d<f32>;

fn hash(p: vec2f) -> f32 {
	var q = fract(vec3f(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
fn hash2(p: vec2f) -> vec2f {
	var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
	q += dot(q, q.yzx + 33.33);
	return fract((q.xx + q.yz) * q.zy);
}

// stars in cells of the picture: at most one a cell, most of them faint
fn stars(px: vec2f, cell: f32, share: f32, size: f32, low: f32) -> vec3f {
	let g = floor(px / cell);
	if (hash(g + cell) > share) { return vec3f(0.0); }
	let at = (0.2 + 0.6 * hash2(g * 1.7 + cell)) * cell;
	let d = px - g * cell - at;
	let mag = pow(hash(g + 11.3), 5.0);
	let r2 = dot(d, d);
	var core = exp(-r2 / (size * (0.28 + 0.9 * mag)));
	// a little flare round the brightest
	core += mag * mag * 0.12 * exp(-sqrt(r2) / (size * 1.8));
	let rate = 1.5 + 4.0 * hash(g + 3.7);
	let phase = 6.283 * hash(g + 5.1);
	// (it's moving air that makes them twinkle: more of it, more twinkling)
	let twinkle = 1.0 + (0.14 + 0.5 * low + 0.3 * u.drift.z) *
		sin(u.view.z * rate + phase) * sin(u.view.z * rate * 0.37 + phase * 2.0);
	// most stars are white; some lean blue, a few orange
	var tint = mix(vec3f(0.78, 0.86, 1.0), vec3f(1.0, 0.82, 0.62), smoothstep(0.55, 1.0, hash(g + 9.9)));
	tint = mix(vec3f(1.0), tint, 0.7);
	return tint * core * (0.22 + 1.6 * mag) * twinkle;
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
	let veil = textureLoad(probeT, vec2i(0, 0), 0).r;
	let sunShows = u.zenith.a * (1.0 - veil * mix(0.82, 0.985, u.cloudDark.a));
	let moonShows = u.horizon.a * (1.0 - veil * mix(0.7, 0.97, u.cloudDark.a));
	let up = heightAt(q.y);
	let low = pow(1.0 - up, 3.0);
	let clear = smoothstep(0.01, 0.2, cloudHeightAt(q.y));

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
		let towards = exp(-pow((q.x - sun.x) * 1.15, 2.0));
		col = mix(col, u.sunside.rgb, towards * pow(1.0 - up, 3.2) * 0.95);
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
			var seen = u.glow.a * showing * showing * (1.0 - 0.75 * low) * (1.0 - fog);
			// (the moon's glare drowns the faint ones near it)
			seen *= 1.0 - 0.6 * u.horizon.a * u.sunside.a * exp(-moonDist * 3.0);
			seen *= smoothstep(moonR, moonR * 1.3, moonDist);
			if (seen > 0.01) {
				col += (stars(px, 13.0, 0.5, 0.55, low) + stars(px + 71.0, 47.0, 0.55, 1.1, low) * 1.8) * seen;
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
			var glare = u.sunside.a * (0.30 * exp(-moonDist * 26.0) + 0.07 * exp(-moonDist * 5.5));
			// haze spreads it
			glare += u.sunside.a * (fog + veil * 0.6) * 0.16 * exp(-moonDist * 3.2);
			col += vec3f(0.72, 0.8, 1.0) * glare * moonShows * (1.0 - day);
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
			let r = 0.02;
			let disc = 1.0 - smoothstep(r * 0.85, r * 1.2, d);
			let glare = 0.5 * exp(-d * 24.0) + (0.3 * exp(-d * 5.5) + 0.12 * exp(-d * 1.5)) * shafts;
			// behind cloud the disc goes first, then the glare
			col += u.sunCol.rgb * (disc * 6.0 * sunShows * sunShows + glare * mix(sunShows, 1.0, 0.12) * u.zenith.a);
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
	col = pow(max(col, vec3f(0.0)), vec3f(1.0 / 2.2));
	// (grain, a level's worth, or the night's long gradients band)
	return vec4f(col + grain, 1.0);
}
`;
