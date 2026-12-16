// Scrolling can leave the main thread busy with layout and image decodes
// for several frames. Keep falling against the most recent tile positions.
import { createStreaks, type RainFrame } from "./streaks";

let ctx: OffscreenCanvasRenderingContext2D;
let frame: RainFrame;
const draw = createStreaks();
const step = 1000 / 60;
let last = 0;
let clock = 0;

function tick(now: number) {
	requestAnimationFrame(tick);
	const since = now - clock;
	if (since < step - 2) return;
	clock = now - Math.min(step, Math.max(0, since - step));
	const dt = Math.max(0, Math.min(0.08, (now - last) / 1000));
	last = now;
	const w = Math.round(frame.w * frame.dpr);
	const h = Math.round(frame.h * frame.dpr);
	if (ctx.canvas.width !== w) ctx.canvas.width = w;
	if (ctx.canvas.height !== h) ctx.canvas.height = h;
	ctx.clearRect(0, 0, w, h);
	const hits = draw(ctx, frame, dt);
	if (hits.length) postMessage(hits);
}

onmessage = ({ data }: MessageEvent<OffscreenCanvas | RainFrame>) => {
	if (data instanceof OffscreenCanvas) {
		ctx = data.getContext("2d")!;
		return;
	}
	if (!frame) {
		last = performance.now();
		requestAnimationFrame(tick);
	}
	frame = data;
};
