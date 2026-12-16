// The continuous part of the rain. It runs on its own animation clock in
// rainWorker.ts, or on the page's clock where OffscreenCanvas isn't available.
// All positions are in viewport CSS pixels. Only the page knows the DOM.
export interface RainFrame {
	x: number;
	y: number;
	w: number;
	h: number;
	dpr: number;
	amount: number;
	plenty: number;
	drizzle: boolean;
	wind: number;
	pan: number;
	color: string;
	day: number;
	flash: number;
	flashX: number;
	flashY: number;
	edges: {
		id: number;
		left: number;
		right: number;
		top: number;
		bottom: number;
		prevTop: number;
	}[];
}

export interface Hit {
	id: number;
	offset: number;
	amount: number;
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface Drop {
	x: number;
	y: number;
	z: number;
	speed: number;
	slant: number;
	length: number;
	width: number;
	alpha: number;
	strength: number;
}

// A soft cross section, brightening towards the head. Shear this along
// the velocity of each drop. No per-drop gradients or canvas filters.
function streak(color: string) {
	const canvas =
		typeof document === "undefined"
			? new OffscreenCanvas(24, 96)
			: document.createElement("canvas");
	canvas.width = 24;
	canvas.height = 96;
	const c = canvas.getContext("2d")!;
	c.fillStyle = color;
	c.fillRect(0, 0, 24, 96);
	c.globalCompositeOperation = "destination-in";
	const across = c.createLinearGradient(0, 0, 24, 0);
	across.addColorStop(0, "transparent");
	across.addColorStop(0.22, "#0003");
	across.addColorStop(0.5, "#000");
	across.addColorStop(0.78, "#0003");
	across.addColorStop(1, "transparent");
	c.fillStyle = across;
	c.fillRect(0, 0, 24, 96);
	const along = c.createLinearGradient(0, 0, 0, 96);
	along.addColorStop(0, "transparent");
	along.addColorStop(0.52, "#0009");
	along.addColorStop(0.88, "#000");
	along.addColorStop(1, "transparent");
	c.fillStyle = along;
	c.fillRect(0, 0, 24, 96);
	return canvas;
}

export function createStreaks() {
	let sprite: ReturnType<typeof streak>;
	let color = "";
	let time = 0;
	let pan = 0;
	let left = 0;
	let span = 1;
	const drops: Drop[] = [];
	const hits: Hit[] = [];

	const reset = (d: Drop, y: number) => {
		// Most are distant pinpricks, some are at the depth of the tiles,
		// and a few pass close enough to fall out of focus.
		const z = Math.random() ** 1.85;
		const defocus = Math.max(0, (z - 0.76) / 0.24) ** 2;
		d.z = z;
		d.x = left + Math.random() * span;
		d.y = y;
		d.speed = (260 + 1500 * z) * (0.84 + 0.32 * Math.random());
		d.slant = (Math.random() - 0.5) * 0.065;
		d.length = d.speed * (0.013 + 0.009 * Math.random());
		d.width = 1.36 + 1.42 * z + defocus * 5.5;
		d.alpha =
			((0.078 + 0.4 * z) * (0.65 + 0.55 * Math.random())) / (1 + 1.8 * defocus);
		d.strength = 1;
		return d;
	};

	return (ctx: Context, f: RainFrame, dt: number) => {
		const { w, h, dpr, wind, amount } = f;
		time += dt;
		const panned = f.pan - pan;
		pan = f.pan;
		const reach = h * (Math.abs(wind) + 0.08);
		left = f.x - (wind > 0 ? reach : 0);
		span = w + reach;
		const count = Math.round(
			Math.min(1900, Math.max(320, (w * h) / 1350) * amount * f.plenty)
		);
		const seed = !drops.length;
		while (drops.length < count)
			drops.push(
				reset({} as Drop, f.y + Math.random() * h * (seed ? 1 : -0.36))
			);
		drops.length = count;
		if (!sprite || color !== f.color) {
			color = f.color;
			sprite = streak(color);
		}

		hits.length = 0;
		const speed = f.drizzle ? 0.55 : 0.82 + 0.2 * amount;
		const exposure = f.drizzle ? 0.46 : 0.76 + 0.25 * amount;
		const brightness = (0.91 + 0.28 * f.day) * (f.drizzle ? 0.7 : 1);
		ctx.save();
		for (const d of drops) {
			const prevY = d.y;
			const dy = d.speed * speed * dt;
			// Adjacent drops share a gust. Depth changes parallax and the
			// apparent fall speed, without rotating the trails during pans.
			const gust = Math.sin(d.x * 0.007 + time * 1.7 + d.z * 3.5);
			const slope =
				wind * (1.12 - 0.2 * d.z) +
				d.slant +
				(0.026 + Math.abs(wind) * 0.12) * gust;
			d.y += dy;
			d.x += slope * dy - panned * (0.26 + d.z * 0.38);
			if (d.x < left) d.x += span;
			else if (d.x > left + span) d.x -= span;
			if (d.z > 0.53) {
				for (const s of f.edges) {
					if (d.x < s.left || d.x > s.right) continue;
					if (prevY >= s.prevTop || d.y < s.top || d.y > s.bottom) continue;
					d.strength *= 0.5;
					// Limit the spray from a fast scroll through many rows.
					if (hits.length < 24 && Math.random() < 0.15)
						hits.push({ id: s.id, offset: d.x - s.left, amount: d.strength });
				}
			}
			const length = d.length * exposure;
			if (d.strength < 0.15 || d.y - length > f.y + h) {
				reset(d, f.y - Math.random() * 40);
				continue;
			}
			const x = d.x - f.x;
			const y = d.y - f.y;
			if (y < 0 || x < -length || x > w + length) continue;
			let light = brightness * (0.88 + 0.12 * gust);
			if (f.flash > 0) {
				const dist = Math.hypot(d.x - f.flashX, d.y - f.flashY) / h;
				light += f.flash * (0.95 + 3.7 * Math.exp(-dist * 2));
			}
			ctx.setTransform(dpr, 0, slope * dpr, dpr, x * dpr, y * dpr);
			ctx.globalAlpha = Math.min(1, d.strength * light * d.alpha);
			ctx.drawImage(sprite, -d.width / 2, -length, d.width, length);
		}
		ctx.restore();
		// The worker can draw several frames between geometry updates.
		// A moving edge must only sweep through the rain once.
		for (const s of f.edges) s.prevTop = s.top;
		return hits;
	};
}
