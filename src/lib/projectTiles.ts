// How a project tile turns over (src/components/ProjectTile.tsx). Its two
// faces are metro-dreamland's (.tile-flipper, .tile-front, .tile-back, and
// .is-flipped on the tile for the face that's up), but not its `flip`:
// these turn over in their own way when they're pointed at:
//
//   - they turn away from the pointer: the edge it came in over sinks and
//     the tile goes over around the other axis (in from the left, it turns
//     around the vertical; in from the top, around the horizontal), the
//     way a Metro tile leans away from a finger. Going back, the edge it
//     left by sinks if that's on the same axis; if not it turns back the
//     way it came (the axis can only change while the front is up)
//   - what's on the face that comes up arrives after it, piece by piece:
//     the icon view's glyph, then its words, slide in; a picture settles
//     from a little larger, and its name comes up from the foot (a
//     featured one's caption: the name, then the line under it)
//
// Every so often one turns over by itself as well, like the phone's live
// tiles, and comes back after a few seconds (tick, below). Nothing moves for
// whoever has asked for less motion: the face just changes.
//
// The tilt, the reveal light and the page transitions are metro-dreamland's
// as for any tile; continuum takes whichever face is up (faceUp).

const SELECTOR = "[data-project-flip]";
const FLIP_MS = 600;
// metro-dreamland's (motion/core.ts)
const EASE_IN_OUT = "cubic-bezier(0.45, 0, 0.15, 1)";
const EASE_OUT = "cubic-bezier(0.1, 0.9, 0.2, 1)";

type Axis = "x" | "y";
type Edge = "top" | "bottom" | "left" | "right";

interface Turn {
	back: boolean;
	axis: Axis;
	sign: number; // which way round it went over
	anim: Animation | null;
	parts: Animation[];
	hover: boolean;
	due: number;
}

const turns = new WeakMap<Element, Turn>();
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const cantHover = matchMedia("(hover: none)");

function turnOf(tile: HTMLElement): Turn {
	let t = turns.get(tile);
	if (!t) {
		t = {
			back: tile.classList.contains("is-flipped"),
			axis: tile.dataset.axis === "y" ? "y" : "x",
			sign: 1,
			anim: null,
			parts: [],
			hover: false,
			due: performance.now() + rand(2000, 16000),
		};
		turns.set(tile, t);
	}
	return t;
}

// the edge of the tile nearest a point, by how far across the tile it is
function edgeAt(tile: HTMLElement, x: number, y: number): Edge {
	const r = tile.getBoundingClientRect();
	const fx = (x - r.left) / r.width;
	const fy = (y - r.top) / r.height;
	const near: [Edge, number][] = [
		["left", fx],
		["right", 1 - fx],
		["top", fy],
		["bottom", 1 - fy],
	];
	return near.sort((a, b) => a[1] - b[1])[0][0];
}

// Which way round makes that edge go back into the screen. With CSS's y
// pointing down: rotateX(+) takes the top edge away, rotateY(+) the right.
const axisOf = (edge: Edge): Axis =>
	edge === "left" || edge === "right" ? "y" : "x";
const signOf = (edge: Edge) => (edge === "top" || edge === "right" ? 1 : -1);

// the flipper's angle about its axis now, in (-180, 180]
function angleOf(card: HTMLElement, axis: Axis): number {
	const m = getComputedStyle(card).transform;
	if (!m || m === "none") return 0;
	const v = m
		.match(/\(([^)]+)\)/)?.[1]
		.split(",")
		.map(Number);
	if (!v) return 0;
	// matrix3d, column by column: rotateX has cos at 5 and sin at 6,
	// rotateY cos at 0 and sin at 8. A 2D matrix is flat or edge-on.
	let cos: number, sin: number;
	if (v.length === 16) [cos, sin] = axis === "x" ? [v[5], v[6]] : [v[0], v[8]];
	else [cos, sin] = axis === "x" ? [v[3], 0] : [v[0], 0];
	return (Math.atan2(sin, cos) * 180) / Math.PI;
}

const rotate = (axis: Axis, deg: number) =>
	`rotate${axis.toUpperCase()}(${deg}deg)`;

function arrive(tile: HTMLElement, t: Turn, back: boolean, dur: number) {
	for (const a of t.parts) a.cancel();
	t.parts = [];
	const face = tile.querySelector<HTMLElement>(
		back ? ".tile-back" : ".tile-front"
	);
	if (!face) return;
	// the face is edge-on about halfway through the turn: the first piece
	// starts a little before that, so it's moving as soon as it can be seen
	const start = dur * 0.4;
	const from =
		t.axis === "y" ? "translate3d(1.5rem, 0, 0)" : "translate3d(0, 1rem, 0)";
	const pieces = face.querySelectorAll<HTMLElement>(
		".project-glyph, .project-info, .project-links, .project-year, .project-iconic .tile-label"
	);
	pieces.forEach((el, i) => {
		t.parts.push(
			el.animate(
				[
					{ transform: from, opacity: 0 },
					{ transform: "translate3d(0, 0, 0)", opacity: 1 },
				],
				{
					duration: 460,
					delay: start + i * 55,
					easing: EASE_OUT,
					fill: "backwards",
				}
			)
		);
	});
	const picture = face.querySelector<HTMLElement>(".tile-image img");
	if (picture)
		t.parts.push(
			picture.animate(
				[{ transform: "scale(1.08)" }, { transform: "scale(1)" }],
				{ duration: 900, delay: start, easing: EASE_OUT, fill: "backwards" }
			)
		);
	const caption = face.querySelectorAll<HTMLElement>(".project-caption > span");
	caption.forEach((el, i) => {
		t.parts.push(
			el.animate(
				[
					{ transform: "translate3d(0, 1.25rem, 0)", opacity: 0 },
					{ transform: "translate3d(0, 0, 0)", opacity: 1 },
				],
				{
					duration: 480,
					delay: start + 90 + i * 70,
					easing: EASE_OUT,
					fill: "backwards",
				}
			)
		);
	});
	const strip = face.querySelector<HTMLElement>(".tile-image ~ .tile-label");
	if (strip && !caption.length)
		t.parts.push(
			strip.animate(
				[
					{ transform: "translate3d(0, 100%, 0)" },
					{ transform: "translate3d(0, 0, 0)" },
				],
				{
					duration: 420,
					delay: start + 90,
					easing: EASE_OUT,
					fill: "backwards",
				}
			)
		);
}

// Turn a tile to its back (or front), away from `edge` if there is one.
function turn(tile: HTMLElement, back: boolean, edge?: Edge) {
	const t = turnOf(tile);
	if (t.back === back) return;
	const card = tile.querySelector<HTMLElement>(".tile-flipper");
	if (!card) return;
	const midTurn = t.anim?.playState === "running";
	let from: number;
	let to: number;
	if (midTurn) {
		// caught partway (pointed at and away again quickly): back the
		// short way, on the axis it's already turning about
		from = angleOf(card, t.axis);
		to = back ? (from < 0 ? -180 : 180) : 0;
	} else if (back) {
		// from rest: the axis can change only now, while the front is up
		if (edge) t.axis = axisOf(edge);
		t.sign = edge ? signOf(edge) : 1;
		from = 0;
		to = 180 * t.sign;
	} else {
		// coming back round from the back
		from = 180;
		to = 0;
		const sign = edge && axisOf(edge) === t.axis ? signOf(edge) : -t.sign;
		// (it goes on to 360 or -360, but the front at rest is `none`, and
		// a turn that ends on a full turn hands over to it badly in
		// WebKit: the same turn, a whole turn earlier, ends on 0)
		if (sign > 0) from = -180;
	}
	t.anim?.cancel();
	t.back = back;
	tile.dataset.axis = t.axis;
	tile.classList.toggle("is-flipped", back);
	if (reduce.matches || typeof card.animate !== "function") return;
	const dist = Math.abs(to - from);
	if (dist < 0.5) return;
	const dur = FLIP_MS * (dist / 180);
	// (the class has already put it where it's going; the animation runs
	// it there from where it was, and leaves it to the class at the end)
	t.anim = card.animate(
		[{ transform: rotate(t.axis, from) }, { transform: rotate(t.axis, to) }],
		{ duration: dur, easing: EASE_IN_OUT }
	);
	arrive(tile, t, back, dur);
}

const tileOf = (target: EventTarget | null) =>
	(target as Element | null)?.closest?.<HTMLElement>(SELECTOR) ?? null;

function onScreen(r: DOMRect) {
	return (
		r.width > 0 &&
		r.bottom > 0 &&
		r.right > 0 &&
		r.top < innerHeight &&
		r.left < innerWidth
	);
}

// Every so often one comes round by itself, like a live tile: the icon
// view's picture for a few seconds, then the icon view again for a good
// while. Each keeps its own time, as metro-dreamland's live tiles do, so
// any number can be over at once; only no two start on the same tick, so
// they never turn in step. A featured tile does it only where nothing can point
// at it (a phone): elsewhere its picture stays put until it's pointed at.
// None does while the page is changing (metro-dreamland's html.m-swapping,
// html.m-boot) or for whoever has asked for less motion.
const EDGES: Edge[] = ["top", "bottom", "left", "right"];

function tick() {
	if (document.hidden) return;
	const tiles = document.querySelectorAll<HTMLElement>(SELECTOR);
	// one that was pointed at when it was left some other way (pressed, and
	// the page changed under the pointer: no pointerout comes) goes back
	for (const tile of tiles) {
		const t = turns.get(tile);
		if (t?.hover && !tile.matches(":hover, :focus-visible")) {
			t.hover = false;
			turn(tile, false);
		}
	}
	const html = document.documentElement.classList;
	if (reduce.matches || html.contains("m-swapping") || html.contains("m-boot"))
		return;
	const now = performance.now();
	// one that's over comes back when it's due; of those due to go over,
	// the one that's waited longest goes
	let next: HTMLElement | null = null;
	let nextDue = Infinity;
	for (const tile of tiles) {
		const t = turnOf(tile);
		if (now < t.due || t.hover || t.anim?.playState === "running") continue;
		if (t.back) {
			t.due = now + rand(8000, 18000);
			turn(tile, false);
			continue;
		}
		if (tile.classList.contains("picture-first") && !cantHover.matches)
			continue;
		if (t.due < nextDue && onScreen(tile.getBoundingClientRect())) {
			next = tile;
			nextDue = t.due;
		}
	}
	if (!next) return;
	// its picture for a few seconds
	turnOf(next).due = now + rand(3500, 5000);
	turn(next, true, EDGES[(Math.random() * 4) | 0]);
}

// Coming back from a project's page (the back button, the browser's or the
// page's own), its tile is put on its picture before the page is shown:
// continuum flies the page's picture home only to a face that's up
// (faceUp), and the icon view's is the back. It stays on the picture a
// moment after landing, then turns back to its icon view by itself (tick).
// (A featured tile rests on its picture already.) This runs as the router
// puts the page in, which is before metro-dreamland aims what it kept.
// (the project on show is known by its page's picture, not the address:
// the router puts a page in before it changes the address)
const shownProject = () =>
	document
		.querySelector(".project-view [data-m-keep^='project:']")
		?.getAttribute("data-m-keep")
		?.slice("project:".length) ?? null;
let shown = shownProject();
// the project page just left, until its tile turns up (or it's too late)
let leftFor: { slug: string; until: number } | null = null;

function cameBack() {
	const now = shownProject();
	if (now !== shown) {
		if (shown && !now)
			leftFor = { slug: shown, until: performance.now() + 4000 };
		shown = now;
	}
	if (!leftFor) return;
	if (performance.now() > leftFor.until) {
		leftFor = null;
		return;
	}
	const tile = document.querySelector<HTMLElement>(
		`${SELECTOR}[href="/projects/${CSS.escape(leftFor.slug)}"]`
	);
	if (!tile) return;
	leftFor = null;
	if (!tile.classList.contains("icon-first")) return;
	if (tile.classList.contains("is-flipped")) return;
	tile.classList.add("is-flipped");
	const t = turnOf(tile);
	t.back = true;
	t.due = performance.now() + rand(3000, 4500);
	// (a hidden face's picture is lazy: this one's wanted now)
	const img = tile.querySelector<HTMLImageElement>(".tile-back img");
	if (img) img.loading = "eager";
}

export function startProjectTiles() {
	new MutationObserver(cameBack).observe(document.body, {
		childList: true,
		subtree: true,
	});
	addEventListener(
		"pointerover",
		(e) => {
			if (e.pointerType !== "mouse") return;
			const tile = tileOf(e.target);
			if (!tile || tile.contains(e.relatedTarget as Node | null)) return;
			turnOf(tile).hover = true;
			turn(tile, true, edgeAt(tile, e.clientX, e.clientY));
		},
		{ passive: true }
	);
	addEventListener(
		"pointerout",
		(e) => {
			if (e.pointerType !== "mouse") return;
			const tile = tileOf(e.target);
			if (!tile || tile.contains(e.relatedTarget as Node | null)) return;
			const t = turnOf(tile);
			t.hover = false;
			t.due = performance.now() + rand(8000, 16000);
			turn(tile, false, edgeAt(tile, e.clientX, e.clientY));
		},
		{ passive: true }
	);
	addEventListener("focusin", (e) => {
		const tile = tileOf(e.target);
		if (!tile || !(e.target as Element).matches(":focus-visible")) return;
		turnOf(tile).hover = true;
		turn(tile, true);
	});
	addEventListener("focusout", (e) => {
		const tile = tileOf(e.target);
		if (!tile || tile.contains(e.relatedTarget as Node | null)) return;
		turnOf(tile).hover = false;
		turn(tile, false);
	});
	setInterval(tick, 500);
}
