// The sky, drawn with WebGL: one fragment shader over the whole canvas,
// everything in it worked out per pixel, per frame. This is how all of it
// used to be drawn. Now it's the low quality's (gpu.ts), and the medium's
// where there's no WebGPU; with WebGPU, skyGpu.ts draws the medium and the
// high. What's drawn, and from what, is sky.ts's business: see there.

import { linear, type Frame, type Rgb, type SkyRenderer } from "./skyFrame";

const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;

uniform vec2 uSize;      // the canvas, CSS px
uniform vec2 uWin;       // the window, CSS px
uniform float uLeft;     // where the canvas's left edge is in the window, CSS px
uniform float uScale;    // device px drawn per CSS px
uniform float uTime;     // seconds
uniform vec2 uDrift;     // how far the cloud has blown, cloud units
uniform vec3 uZenith, uHorizon, uSunside, uSunCol;
uniform vec3 uCloudLit, uCloudDark, uFogCol;
uniform vec2 uSun, uMoon;   // window-heights from the canvas's top left
uniform float uSunPower, uMoonPower, uMoonLit, uByMoon;
uniform float uCover, uGloom, uFog, uStars, uDay;
uniform vec4 uLow;       // low cloud: cover, how heaped (1 cumulus, 0 a flat sheet), how soft-edged, how big
uniform vec2 uMid;       // middle cloud: cover, how lumpy (1 altocumulus, 0 altostratus)
uniform vec3 uHigh;      // high cloud: cover, how fibrous (cirrus), how grainy (cirrocumulus)
uniform float uWind;     // 0 calm to 1 a gale
uniform vec3 uGlow;      // the low sun on cloud that's high enough to still be in it
uniform vec4 uMeteor;    // from, to
uniform float uMeteorT;  // 0..1 along it; < 0 for none
uniform vec3 uFlash;     // lightning: where (window-heights), and how bright

const float PI = 3.14159265;
const float HORIZON = 1.04;
// The cloud doesn't go all the way down to it: it's thinned out to nothing
// by here (of the window's height, from its top), and under that there's
// open sky to the horizon. A page's worth of cloud is a lot of cloud.
const float CLOUD_END = 0.8;

float hash(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * 0.1031);
	q += dot(q, q.yzx + 33.33);
	return fract((q.x + q.y) * q.z);
}
vec2 hash2(vec2 p) {
	vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
	q += dot(q, q.yzx + 33.33);
	return fract((q.xx + q.yz) * q.zy);
}
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
	return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
	           mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
const mat2 TURN = mat2(1.6, 1.2, -1.2, 1.6);
// The cloud's own noise: smooth at its largest scales (where the masses
// are) and billowed below that, each octave a field of round swellings
// with creases between them, which is what the edge of a cumulus is.
float billows(vec2 p) {
	float v = 0.0, a = 0.5, total = 0.0;
	for (int i = 0; i < OCTAVES; i++) {
		float n = noise(p);
		if (i >= 2) n = mix(n, abs(2.0 * n - 1.0) + 0.17, 0.7 * uLow.y);
		v += a * n;
		total += a;
		p = TURN * p;
		a *= 0.5;
	}
	return v / total;
}
float fbm3(vec2 p) {
	float v = 0.0, a = 0.5;
	for (int i = 0; i < 3; i++) { v += a * noise(p); p = TURN * p; a *= 0.5; }
	return v / 0.875;
}

// how high a point of the picture is, 0 at the horizon to 1 overhead
// (the same squeeze as weather.ts puts the sun and moon through)
float heightAt(float y) {
	float t = max(0.0, 1.0 - y / HORIZON);
	return pow(t, 1.0 / 0.72);
}

// ...and how high in the part of it that has cloud in it: 0 where the
// cloud ends
float cloudHeightAt(float y) {
	float t = max(0.0, 1.0 - y / CLOUD_END);
	return pow(t, 1.0 / 0.72);
}

// where a point of the picture meets the cloud layer
vec2 cloudAt(vec2 q) {
	// (the top of the picture is well up the sky, not straight overhead:
	// right overhead a flat layer is all one stretched-out patch)
	float el = max(cloudHeightAt(q.y), 0.02) * PI * 0.36;
	// (not the whole width of sky the sun and moon are placed across: a
	// flat layer seen that wide bends into arcs at the top of the picture)
	float span = radians(50.0) * clamp(uWin.x / uWin.y / 1.6, 0.45, 1.25);
	float az = (q.x * uWin.y / uWin.x - 0.5) * 2.0 * span;
	vec3 dir = vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));
	return dir.xz / (dir.y + 0.16) * 1.9;
}

// How much low cloud there is at a point of its layer, 0 to 1. What kind
// it is is a matter of degree: how heaped its shapes are, how sharp its
// edges, how big its masses (uLow).
float cloud(vec2 c, float detail) {
	float cover = uLow.x;
	vec2 w = c + uDrift;
	// (a wind draws cloud out along itself)
	w.x *= 1.0 - 0.22 * uWind;
	// (shapes change as they go: a second lot of noise, blowing through
	// the first a little faster)
	vec2 push = vec2(noise(w * 0.55 + uDrift * 0.35 + 3.1),
	                 noise(w * 0.55 - uDrift * 0.25 + vec2(7.7, 1.3))) - 0.5;
	vec2 at = w * 1.45 * uLow.w + push * 1.3;
	float n = detail > 0.5 ? billows(at) : fbm3(at);
#ifdef DETAIL
	// (the edges are eaten into by finer stuff, as a real cloud's are: a
	// heap's more than a sheet's, and more the harder it's blowing)
	if (detail > 0.5)
		n -= (0.03 + 0.045 * uLow.y + 0.05 * uWind) * (fbm3(at * 4.7 + uDrift * 0.6) - 0.5) * 2.0;
#endif
	float edge = mix(0.72, 0.12, cover * cover * (3.0 - 2.0 * cover) * 0.5 + cover * 0.5);
	float d = smoothstep(edge, edge + mix(0.2, 0.46, cover) * uLow.z, n);
	// (a sky that's all cloud has no holes in it, only thinner places)
	return max(d, smoothstep(0.9, 1.0, cover) * (0.5 + 0.3 * n));
}


// The middle level: a sheet, in patches or whole. Altostratus is just
// that; altocumulus is the sheet broken into rows of small rounded lumps.
// It's higher, so finer, and slower across the sky.
float midCloud(vec2 c) {
	if (uMid.x < 0.01) return 0.0;
	vec2 m = c * 1.9 + uDrift * vec2(0.62, 0.5) + 31.0;
	vec2 push = vec2(noise(m * 0.6 + 5.0), noise(m * 0.6 + vec2(9.2, 2.7))) - 0.5;
	// where the cloud is at all: big soft patches
	float n = fbm3(m * 0.42 + push * 0.5);
	float soft = 0.3;
	if (uMid.y > 0.01) {
		// ...and within them, altocumulus: small rounded heaps close
		// together, each its own shape. The same sort of noise as the
		// patches, finer and set at an angle to them, and part of the
		// same shape (not holes cut out of it), so the heaps are whole
		// and soft-edged and thin out towards a patch's rim.
		float heaps = fbm3(mat2(0.8, 0.6, -0.6, 0.8) * m * 1.55 + push * 1.5 + 13.0);
		n = mix(n, n * 0.52 + heaps * 0.48, uMid.y);
		soft = mix(soft, 0.17, uMid.y);
	}
	// (mixing the two narrows the spread of values: the edge is set for that)
	float edge = mix(0.72, 0.2, uMid.x) + 0.03 * uMid.y;
	float d = smoothstep(edge, edge + soft, n);
	return max(d, smoothstep(0.9, 1.0, uMid.x) * (1.0 - uMid.y) * 0.7);
}

// The high level: ice. A thin sheet (cirrostratus), or the sheet combed
// into streaks by the wind up there (cirrus: longer the harder it blows),
// or broken into grains (cirrocumulus).
float highCloud(vec2 c) {
	if (uHigh.x < 0.01) return 0.0;
	vec2 h = c * 0.9 + uDrift * 0.3 + 17.0;
	float edge = mix(0.8, 0.08, uHigh.x);
	float sheet = smoothstep(edge, edge + 0.42, fbm3(h * 0.5));
	float kind = 0.72;
	if (uHigh.y > 0.01) {
		float pull = 1.9 * (1.0 + 0.9 * uWind);
		float n = fbm3(vec2(h.x * 0.5 + h.y * 0.3, h.y * pull - h.x * 0.4) + 1.8 * noise(h * 0.7));
		kind = mix(kind, smoothstep(0.4, 0.9, n) * 1.25, uHigh.y);
	}
	if (uHigh.z > 0.01) {
		vec2 g = mat2(0.8, 0.6, -0.6, 0.8) * h * 9.0;
		g += 0.8 * (vec2(noise(h * 3.1 + 2.0), noise(h * 3.1 + vec2(6.4, 1.9))) - 0.5);
		float grains = 0.6 * noise(g) + 0.4 * noise(TURN * g * 0.93 + 4.0);
		kind = mix(kind, smoothstep(0.4, 0.62, grains), uHigh.z);
	}
	return clamp(sheet * kind, 0.0, 1.0);
}

// stars in cells of the picture: at most one a cell, most of them faint
vec3 stars(vec2 px, float cell, float share, float size, float low) {
	vec2 g = floor(px / cell);
	float pick = hash(g + cell);
	if (pick > share) return vec3(0.0);
	vec2 at = (0.2 + 0.6 * hash2(g * 1.7 + cell)) * cell;
	vec2 d = px - g * cell - at;
	float mag = pow(hash(g + 11.3), 5.0);
	float r2 = dot(d, d);
	float core = exp(-r2 / (size * (0.28 + 0.9 * mag)));
	// a little flare round the brightest
	core += mag * mag * 0.12 * exp(-sqrt(r2) / (size * 1.8));
	float rate = 1.5 + 4.0 * hash(g + 3.7);
	float phase = 6.283 * hash(g + 5.1);
	// (it's moving air that makes them twinkle: more of it, more twinkling)
	float twinkle = 1.0 + (0.14 + 0.5 * low + 0.3 * uWind) *
		sin(uTime * rate + phase) * sin(uTime * rate * 0.37 + phase * 2.0);
	// most stars are white; some lean blue, a few orange
	float warmth = hash(g + 9.9);
	vec3 tint = mix(vec3(0.78, 0.86, 1.0), vec3(1.0, 0.82, 0.62), smoothstep(0.55, 1.0, warmth));
	tint = mix(vec3(1.0), tint, 0.7);
	return tint * core * (0.22 + 1.6 * mag) * twinkle;
}

void main() {
	vec2 px = vec2(gl_FragCoord.x, uSize.y * uScale - gl_FragCoord.y) / uScale;
	// (the sky's drawn in the window's coordinates, and the canvas can start
	// left of the window: under the iPhone Duo's side rail)
	px.x += uLeft;
	vec2 q = px / uWin.y;
	float up = heightAt(q.y);
	float low = pow(1.0 - up, 3.0);
	// (the same two for the cloud, which ends higher up the picture)
	float cloudUp = cloudHeightAt(q.y);
	float cloudLow = pow(1.0 - cloudUp, 3.0);

	// ---- the air ----
	vec3 col = mix(uZenith, uHorizon, pow(1.0 - up, 2.4));
	// the horizon under the sun, at either end of the day
	float towards = exp(-pow((q.x - uSun.x) * 1.15, 2.0));
	col = mix(col, uSunside, towards * pow(1.0 - up, 3.2) * 0.95);

	// ---- cloud, and how much of it is in the way of the light ----
	vec2 lightAt = mix(uSun, uMoon, uByMoon);
	float there = 0.0, thick = 0.0, veil = 0.0;
	vec2 c = cloudAt(q);
	vec2 lc = cloudAt(lightAt);
	if (uLow.x > 0.01) {
		there = cloud(c, 1.0);
		// more cloud between here and the light: darker. A few steps that
		// way, short ones first, adding up what's passed through.
		vec2 toLight = lc - c;
		float far = length(toLight);
		vec2 hop = toLight / max(far, 0.001) * min(far, 0.5);
		for (int i = 1; i <= STEPS; i++) {
			float t = float(i) / float(STEPS);
			thick += cloud(c + hop * t * t, 0.0);
		}
		thick /= float(STEPS);
		// and over the light itself
		veil = cloud(lc, 0.0);
		// (a sky that's all cloud hides it, and the heavier the more surely)
		veil = mix(veil, 1.0, smoothstep(0.9, 1.0, uLow.x) * (0.55 + 0.45 * uGloom));
	}
	// (all of it thins out into the haze at the horizon)
	float clear = smoothstep(0.01, 0.2, cloudUp);
	there *= clear;
	float mid = midCloud(c) * clear;
	float wisp = highCloud(c) * (1.0 - 0.5 * cloudLow) * clear;
	// the light comes through all three: the low cloud stops it, the
	// middle dims it to a disc with no glare, the ice hardly touches it
	float midVeil = midCloud(lc);
	veil = 1.0 - (1.0 - veil) * (1.0 - 0.72 * midVeil) * (1.0 - 0.2 * highCloud(lc));
	float sunShows = uSunPower * (1.0 - veil * mix(0.82, 0.985, uGloom));
	float moonShows = uMoonPower * (1.0 - veil * mix(0.7, 0.97, uGloom));

	// ---- stars ----
	float moonDist = distance(q, uMoon);
	float moonR = 0.021;
	if (uStars > 0.01) {
		float seen = uStars * (1.0 - there) * exp(-mid * 4.5) * (1.0 - 0.65 * wisp) * (1.0 - 0.75 * low) * (1.0 - uFog);
		// (the moon's glare drowns the faint ones near it)
		seen *= 1.0 - 0.6 * uMoonPower * uMoonLit * exp(-moonDist * 3.0);
		seen *= smoothstep(moonR, moonR * 1.3, moonDist);
		if (seen > 0.01) {
			vec3 s = stars(px, 13.0, 0.5, 0.55, low) + stars(px + 71.0, 47.0, 0.55, 1.1, low) * 1.8;
			col += s * seen;
		}
		// a meteor: bright at the head, the trail fading behind it
		if (uMeteorT >= 0.0) {
			vec2 a = uMeteor.xy, b = uMeteor.zw;
			vec2 head = mix(a, b, uMeteorT);
			vec2 along = normalize(b - a);
			vec2 rel = q - head;
			float back = -dot(rel, along);
			float off = length(rel + along * clamp(back, 0.0, 0.16));
			float trail = exp(-off * off / 0.0000035) * exp(-max(back, 0.0) * 26.0);
			col += vec3(0.9, 0.95, 1.0) * trail * sin(PI * uMeteorT) * 1.6 * uStars * (1.0 - there);
		}
	}

	// ---- the moon ----
	if (uMoonPower > 0.01) {
		vec2 m = (q - uMoon) / moonR;
		float r2 = dot(m, m);
		vec3 moon = vec3(0.0);
		float disc = 1.0 - smoothstep(0.92, 1.04, r2);
		if (disc > 0.0) {
			vec3 n = vec3(m.x, -m.y, sqrt(max(0.0, 1.0 - r2)));
			// lit from the sun's side, by as much as its phase
			vec2 side = uSun - uMoon;
			side = normalize(vec2(side.x, -side.y));
			float inc = acos(clamp(2.0 * uMoonLit - 1.0, -1.0, 1.0));
			vec3 l = vec3(side * sin(inc), cos(inc));
			// (the moon's dust throws light back the way it came: it's
			// nearly as bright at the limb as in the middle)
			float lit = pow(smoothstep(-0.02, 0.22, dot(n, l)), 0.75);
			float seas = fbm3(m * 1.7 + 4.0);
			float ground = mix(0.62, 1.0, smoothstep(0.38, 0.62, seas));
			moon = vec3(1.0, 0.975, 0.93) * (lit * ground + 0.018);
			// by day it's as pale as the sky lets it be
			float hid = max(there, 0.8 * mid);
			col = mix(col, col * (1.0 - 0.6 * (1.0 - uDay)), disc * (1.0 - hid));
			col += moon * disc * mix(1.0, 0.42, uDay) * mix(1.0, 0.12, hid) * uMoonPower;
		}
		float glow = uMoonLit * (0.30 * exp(-moonDist * 26.0) + 0.07 * exp(-moonDist * 5.5));
		// haze spreads it
		glow += uMoonLit * (uFog + veil * 0.6) * 0.16 * exp(-moonDist * 3.2);
		col += vec3(0.72, 0.8, 1.0) * glow * moonShows * (1.0 - uDay);
	}

	// ---- cloud ----
	vec3 lamp = mix(uSunCol * uSunPower, vec3(0.6, 0.68, 0.9) * uMoonPower * uMoonLit * 0.5, uByMoon);
	float nearLight = exp(-distance(q, lightAt) * 3.6);
	vec3 farCloud = mix(uHorizon, uCloudDark, 0.5 + 0.5 * uGloom);
	if (wisp > 0.0) {
		// (ice cloud is thin: it's the colour of the light, and the sky shows through)
		vec3 ice = mix(uCloudLit, uHorizon, 0.2) + lamp * nearLight * 0.5;
		// (the highest cloud is the last the sun leaves and the first it finds)
		ice += uGlow * (0.65 + 0.35 * towards);
		col = mix(col, ice, wisp * 0.62);
	}
	// a sheet of ice across the light bends it into a ring, 22 degrees out
	float sheetIce = uHigh.x * (1.0 - uHigh.y) * (1.0 - uHigh.z);
	if (sheetIce > 0.05) {
		float ring = distance(q, lightAt) - 0.2;
		// (sharp on the inside, fading outwards)
		float halo = exp(-ring * ring / (ring < 0.0 ? 0.00006 : 0.0009));
		col += lamp * halo * sheetIce * 0.13 * (1.0 - there) * (1.0 - mid);
	}
	if (mid > 0.0) {
		// the middle level: paler and flatter than the low cloud, thin
		// where it's lit through and grey where it's thick
		// lit like the low cloud is, if less starkly: the side of a patch
		// away from the light (the sun, or at night the moon) has the rest
		// of the patch in its way, and its thick middle is greyer than
		// its edges
		float midShade = 0.2 + 0.4 * mid;
#ifdef LAYERS
		vec2 toLight = lc - c;
		float mfar = length(toLight);
		float behind = midCloud(c + toLight / max(mfar, 0.001) * min(mfar, 0.22));
		midShade = clamp(0.08 + 0.3 * mid + 0.62 * behind * mix(0.6, 1.0, uByMoon), 0.0, 1.0);
#endif
		vec3 midCol = mix(uCloudLit, mix(uCloudDark, uCloudLit, 0.22), midShade);
		// at either end of the day the sun's under it, and lights it from
		// below: pink and orange, most on the sun's side of the sky
		midCol += uGlow * (0.45 + 0.55 * towards) * (1.0 - 0.45 * mid);
		midCol += lamp * nearLight * (1.0 - 0.6 * mid) * 0.6;
		midCol = mix(midCol, farCloud, cloudLow * 0.75);
		if (uFlash.z > 0.0) midCol += vec3(0.62, 0.7, 1.0) * uFlash.z * 0.2;
		col = mix(col, midCol, (1.0 - exp(-mid * 3.2)) * 0.92);
	}
	if (there > 0.0) {
		// what gets through the cloud between here and the light...
		float light = exp(-thick * mix(2.3, 3.6, uGloom));
		// ...and through this bit of it: we're underneath, so the thick
		// middle of a cloud is its dark belly, and its thin edges are lit
		// right through
		light *= mix(1.0, 0.4, there * there);
		light = mix(1.0, light, smoothstep(0.0, 0.5, there));
		// (the shade isn't black: it's lit by the sky, bluer by day)
		vec3 shade = mix(uCloudDark, uCloudDark * 0.72 + uZenith * 0.5, 0.45 * uDay * (1.0 - uGloom));
		vec3 cloudCol = mix(shade, uCloudLit, light);
		// (soft at the edges: a cloud thins out, it doesn't stop)
		float solid = 1.0 - exp(-there * 5.0);
#ifdef RELIEF
		// A cheaper sort of depth, for heaped cloud. The same cloud a little
		// higher up is the same shapes seen a little further off: where
		// that shows past the edge of the base, it's the cloud's side, and
		// it's in the light. The base itself is in its own shade.
		if (uLow.y > 0.3) {
			float top = cloud(c * (1.0 + 0.16 * uLow.y), 0.0) * clear;
			float flank = (1.0 - exp(-top * 5.0)) * (1.0 - solid);
			vec3 flankCol = mix(shade, uCloudLit, 0.55 + 0.45 * exp(-thick * 2.0));
			cloudCol *= mix(1.0, 0.84, there * uLow.y);
			float all = solid + flank;
			cloudCol = (cloudCol * solid + flankCol * flank) / max(all, 0.001);
			solid = all;
		}
#endif
		// a sky that's all cloud isn't all one grey: darker where it's deeper
		if (uLow.x > 0.85) {
			float belly = fbm3(c * 0.5 + uDrift * 0.8 + 9.0);
			cloudCol *= mix(1.0, 0.66 + 0.62 * belly, smoothstep(0.85, 1.0, uLow.x));
		}
		// thin cloud near the light glows with it
		cloudCol += uGlow * 0.3 * towards * (1.0 - 0.7 * there);
		// (not through a storm's worth of it, though)
		cloudCol += lamp * nearLight * (1.0 - there * 0.75) * (1.0 - veil * 0.5) * 0.85 * (1.0 - 0.85 * uGloom);
		// and far cloud goes the colour of the far sky
		cloudCol = mix(cloudCol, farCloud, cloudLow * 0.7);
		// lightning lights it from inside: brightest round where the bolt
		// left it, the thin parts more than the thick, and all of it a little
		if (uFlash.z > 0.0) {
			float fd = distance(q, uFlash.xy);
			float lit = uFlash.z * (0.16 + 0.95 * exp(-fd * 1.7) + 0.5 * exp(-fd * 6.0));
			cloudCol += vec3(0.62, 0.7, 1.0) * lit * (1.0 - 0.55 * thick) * (0.55 + 0.45 * fbm3(c * 2.3 + uDrift));
		}
		col = mix(col, cloudCol, solid);
	}
#ifdef LAYERS
	// under heavy cloud, scud: ragged dark scraps, lower, so going faster
	if (uGloom > 0.3) {
		vec2 s = c * 0.62 + uDrift * 2.4 + 40.0;
		float n = fbm3(s * 1.25 + 0.9 * noise(s * 2.1));
		float scud = smoothstep(0.5, 0.8, n) * smoothstep(0.3, 0.7, uGloom) * (1.0 - 0.7 * cloudLow) * clear;
		vec3 scudCol = uCloudDark * 0.6;
		if (uFlash.z > 0.0) scudCol += vec3(0.62, 0.7, 1.0) * uFlash.z * 0.12;
		col = mix(col, scudCol, scud * 0.62);
	}
#endif

	// ---- the sun ----
	if (uSunPower > 0.001) {
		float d = distance(q, uSun);
		float r = 0.02;
		float disc = 1.0 - smoothstep(r * 0.85, r * 1.2, d);
		float glare = 0.5 * exp(-d * 24.0) + 0.3 * exp(-d * 5.5) + 0.12 * exp(-d * 1.5);
		// behind cloud the disc goes first, then the glare
		col += uSunCol * (disc * 6.0 * sunShows * sunShows + glare * mix(sunShows, 1.0, 0.12) * uSunPower);
	}

	// ---- under the horizon: the far haze, whatever colour that is ----
	// (Where the cloud thins out above that, what's behind it is the sky,
	// if the sky has any gaps in it; under a sky that's all cloud it's
	// more cloud, too far off to make out, which is the haze's colour.)
	float under = smoothstep(HORIZON * 0.8, HORIZON * 1.1, q.y);
	under = max(under, (1.0 - clear) * smoothstep(0.55, 0.95, uCover));
	if (under > 0.0) {
		vec3 haze = mix(uHorizon, mix(uCloudDark, uCloudLit, 0.3), uCover);
		col = mix(col, haze, under);
	}

	// ---- fog ----
	if (uFog > 0.0) {
		float banks = fbm3(vec2(q.x * 1.4 + uDrift.x * 2.0, q.y * 3.2) + uTime * 0.008);
		float f = uFog * (0.62 + 0.38 * low) * (0.82 + 0.36 * banks);
		vec3 fogCol = uFogCol;
		// whatever light there is spreads through it
		float d = distance(q, lightAt);
		fogCol += mix(uSunCol * sunShows, vec3(0.6, 0.68, 0.9) * moonShows * uMoonLit * 0.4, uByMoon)
			* (0.3 * exp(-d * 2.4) + 0.25 * exp(-d * 9.0)) * uFog;
		col = mix(col, fogCol, clamp(f, 0.0, 1.0));
	}

	// a soft shoulder instead of clipping, then onto the screen
	col = min(col, 0.75) + 0.25 * (1.0 - exp(-max(col - 0.75, 0.0) / 0.25));
	col = pow(max(col, 0.0), vec3(1.0 / 2.2));
	// (grain, a level's worth, or the night's long gradients band)
	col += (hash(gl_FragCoord.xy) - 0.5) / 255.0 * 1.6;
	gl_FragColor = vec4(col, 1.0);
}
`;

const UNIFORMS = [
	"uSize",
	"uWin",
	"uLeft",
	"uScale",
	"uTime",
	"uDrift",
	"uZenith",
	"uHorizon",
	"uSunside",
	"uSunCol",
	"uCloudLit",
	"uCloudDark",
	"uFogCol",
	"uSun",
	"uMoon",
	"uSunPower",
	"uMoonPower",
	"uMoonLit",
	"uByMoon",
	"uCover",
	"uLow",
	"uMid",
	"uHigh",
	"uWind",
	"uGlow",
	"uGloom",
	"uFog",
	"uStars",
	"uDay",
	"uMeteor",
	"uMeteorT",
	"uFlash",
] as const;

/**
 * A sky drawn with WebGL, into a canvas of its own. `defines` is how well
 * (sky.ts: how fine the cloud's shapes are, how far the light's followed
 * through it, and so on). Null if there's no WebGL, or the shader won't
 * build.
 */
export function createGlSky(defines: string): SkyRenderer | null {
	const canvas = document.createElement("canvas");
	let gl: WebGLRenderingContext | null = null;
	let where: Partial<Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>> = {};

	const build = () => {
		gl = canvas.getContext("webgl", {
			alpha: false,
			antialias: false,
			depth: false,
			stencil: false,
			powerPreference: "low-power",
		});
		if (!gl) return false;
		const compile = (type: number, source: string) => {
			const shader = gl!.createShader(type)!;
			gl!.shaderSource(shader, source);
			gl!.compileShader(shader);
			if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
				console.warn("sky:", gl!.getShaderInfoLog(shader));
				return null;
			}
			return shader;
		};
		const vs = compile(gl.VERTEX_SHADER, VERTEX);
		const fs = compile(gl.FRAGMENT_SHADER, defines + FRAGMENT);
		if (!vs || !fs) return false;
		const program = gl.createProgram()!;
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			console.warn("sky:", gl.getProgramInfoLog(program));
			return false;
		}
		gl.useProgram(program);
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		// (one triangle that covers the lot)
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		const at = gl.getAttribLocation(program, "aPos");
		gl.enableVertexAttribArray(at);
		gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
		where = {};
		for (const name of UNIFORMS) where[name] = gl.getUniformLocation(program, name);
		return true;
	};

	let ok = build();
	if (!ok) return null;

	const onLost = (e: Event) => {
		e.preventDefault();
		ok = false;
	};
	const onRestored = () => {
		ok = build();
	};
	canvas.addEventListener("webglcontextlost", onLost);
	canvas.addEventListener("webglcontextrestored", onRestored);

	const lin3 = (name: (typeof UNIFORMS)[number], c: Rgb) =>
		gl!.uniform3f(where[name]!, linear(c[0]), linear(c[1]), linear(c[2]));

	return {
		canvas,
		backend: "webgl",
		alive: () => ok,

		draw(f: Frame) {
			if (!gl || !ok) return false;
			const u = where;
			const { look, nums } = f;
			gl.viewport(0, 0, canvas.width, canvas.height);
			gl.uniform2f(u.uSize!, f.cssW, f.cssH);
			gl.uniform2f(u.uWin!, f.winW, f.winH);
			gl.uniform1f(u.uLeft!, f.left);
			gl.uniform1f(u.uScale!, canvas.width / f.cssW);
			gl.uniform1f(u.uTime!, f.clock);
			gl.uniform2f(u.uDrift!, f.driftX, f.driftY);
			lin3("uZenith", look.zenith);
			lin3("uHorizon", look.horizon);
			lin3("uSunside", look.sunside);
			lin3("uSunCol", look.sun);
			lin3("uCloudLit", look.cloudLit);
			lin3("uCloudDark", look.cloudDark);
			lin3("uFogCol", look.fogTint);
			// (positions come as fractions of the window; the shader's unit is
			// its height both ways)
			gl.uniform2f(u.uSun!, (nums.sunX * f.winW) / f.winH, nums.sunY);
			gl.uniform2f(u.uMoon!, (nums.moonX * f.winW) / f.winH, nums.moonY);
			gl.uniform1f(u.uSunPower!, look.sunPower);
			gl.uniform1f(u.uMoonPower!, look.moonPower);
			gl.uniform1f(u.uMoonLit!, nums.moonLit);
			gl.uniform1f(u.uByMoon!, look.byMoon);
			gl.uniform1f(u.uCover!, nums.cover);
			gl.uniform4f(u.uLow!, nums.lowCover, nums.puff, nums.soft, nums.size);
			lin3("uGlow", look.glow);
			gl.uniform2f(u.uMid!, nums.midCover, nums.midCells);
			gl.uniform3f(u.uHigh!, nums.highCover, nums.fibre, nums.grain);
			gl.uniform1f(u.uWind!, nums.windy);
			gl.uniform1f(u.uGloom!, nums.gloom);
			gl.uniform1f(u.uFog!, nums.fog);
			gl.uniform1f(u.uStars!, look.stars);
			gl.uniform1f(u.uDay!, nums.day);
			if (f.meteor) {
				const { from, to, t } = f.meteor;
				gl.uniform4f(u.uMeteor!, from[0], from[1], to[0], to[1]);
				gl.uniform1f(u.uMeteorT!, t);
			} else gl.uniform1f(u.uMeteorT!, -1);
			gl.uniform3f(u.uFlash!, f.flashX, f.flashY, f.flashLevel);
			gl.drawArrays(gl.TRIANGLES, 0, 3);
			return false;
		},

		destroy() {
			canvas.removeEventListener("webglcontextlost", onLost);
			canvas.removeEventListener("webglcontextrestored", onRestored);
			// (hand the context back now, not whenever the canvas is collected:
			// a browser only allows so many at once)
			gl?.getExtension("WEBGL_lose_context")?.loseContext();
			ok = false;
			gl = null;
		},
	};
}
