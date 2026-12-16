// The sky, drawn with WebGPU: the medium and the high quality (gpu.ts).
// What's drawn, and from what, is sky.ts's business; the shaders are in
// skyShaders.ts, which also says how the drawing's divided up. This is the
// part that runs them.
//
// It's built to cost as little as it can for what it draws:
//
//   - The noise everything's made of is baked into textures once a visit
//     (bake2d, bake3d: a few milliseconds of the card's time, none of this
//     thread's), and kept for as long as the device is.
//   - The cloud is drawn into a picture of its own that's smaller than the
//     canvas and stops where the cloud does: four fifths of the way down the
//     window, where the canvas goes on for another window and more. Under a
//     sky with no cloud in it that pass isn't run at all, nor when the page
//     has been read far enough down that the cloud's off the top of it.
//   - It's built up over frames (each a different sample of every pixel,
//     laid into the last), so one frame needn't be much: a few steps up
//     through the cloud, a few towards the light.
//   - What's under the horizon is the far haze, all one colour, and more
//     than half of a wide window's canvas: it's filled in as the canvas is
//     cleared, and the shader that draws the rest never runs there.
//   - A frame is one buffer of numbers written and one list of commands
//     sent: the bind groups, the pass descriptions and the buffers are all
//     made once and used again.
//   - Where the card can time its own work, the cloud's picture shrinks if
//     frames are taking too long (govern).

import {
	CLOUD_END,
	HORIZON,
	cloudAt,
	linear,
	type Frame,
	type Look,
	type Rgb,
	type SkyRenderer,
} from "./skyFrame";
import {
	BAKE_2D,
	BAKE_3D,
	CLOUD_FLAT,
	CLOUD_VOLUME,
	COMPOSITE,
	MIP_2D,
	MIP_3D,
	NOISE_2D,
	NOISE_3D,
	PROBE_FLAT,
	PROBE_VOLUME,
	RAYS,
	UNIFORM_FLOATS,
} from "./skyShaders";

/** How well the cloud's drawn. */
export interface GpuSkyLevel {
	/** The low cloud has depth, and is marched through (else it's a flat shape, shaded). */
	volumetric: boolean;
	/** The cloud's picture: px per CSS px at most, and px in all. */
	scale: number;
	maxPixels: number;
	/** Shafts of light under broken cloud. */
	rays: boolean;
}

// how long the cloud's pass can take before its picture's made smaller (ms),
// by how much each time, and how small it can get
const BUDGET_MS = 7;
const SHRINK = 0.8;
const SMALLEST = 0.4;
// frames a still sky is built up over before it's left alone
const SETTLED = 20;

// where in a pixel each frame looks: the Halton sequence (bases 2 and 3),
// which fills a square evenly however far along it is
const JITTER = Array.from({ length: 16 }, (_, i) => {
	const halton = (index: number, base: number) => {
		let f = 1;
		let r = 0;
		for (let n = index; n > 0; n = Math.floor(n / base)) {
			f /= base;
			r += f * (n % base);
		}
		return r;
	};
	return [halton(i + 1, 2) - 0.5, halton(i + 1, 3) - 0.5];
});

const smooth = (lo: number, hi: number, v: number) => {
	const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
	return t * t * (3 - 2 * t);
};

// The haze under the horizon as the screen has it, a channel at a time: the
// composite shader's, colour for colour (its mix, its soft shoulder, and its
// way onto the screen).
function hazeOf(look: Look, cover: number, i: number) {
	const far = linear(look.cloudDark[i]) * 0.7 + linear(look.cloudLit[i]) * 0.3;
	const haze = linear(look.horizon[i]) + (far - linear(look.horizon[i])) * cover;
	const soft = Math.min(haze, 0.75) + 0.25 * (1 - Math.exp(-Math.max(haze - 0.75, 0) / 0.25));
	return Math.max(soft, 0) ** (1 / 2.2);
}

// A shader, or an error that says what's wrong with it and where.
async function compile(device: GPUDevice, label: string, code: string) {
	const module = device.createShaderModule({ label, code });
	const info = await module.getCompilationInfo();
	const errors = info.messages.filter((m) => m.type === "error");
	if (errors.length)
		throw new Error(
			`sky shader "${label}": ` +
				errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join("; ")
		);
	return module;
}

// ---------------------------------------------------------------------------
// The noise: baked once per device, shared by every sky made with it.
// ---------------------------------------------------------------------------

interface Noise {
	a: GPUTexture;
	c: GPUTexture;
	/** The 3D noise, for cloud with depth: only baked when that's wanted. */
	volume: Promise<GPUTexture> | null;
}
const noises = new WeakMap<GPUDevice, Promise<Noise>>();

async function bake2d(device: GPUDevice): Promise<Noise> {
	const levels = Math.log2(NOISE_2D) + 1;
	const make = (label: string) =>
		device.createTexture({
			label,
			size: [NOISE_2D, NOISE_2D],
			format: "rgba8unorm",
			mipLevelCount: levels,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
		});
	const a = make("sky noise a");
	const c = make("sky noise c");
	const [bake, shrink] = await Promise.all([
		compile(device, "bake 2d", BAKE_2D),
		compile(device, "mip 2d", MIP_2D),
	]);
	const target = [{ format: "rgba8unorm" as const }];
	const [intoA, intoC, mip] = await Promise.all([
		device.createRenderPipelineAsync({
			layout: "auto",
			vertex: { module: bake, entryPoint: "vs" },
			fragment: { module: bake, entryPoint: "fsA", targets: target },
		}),
		device.createRenderPipelineAsync({
			layout: "auto",
			vertex: { module: bake, entryPoint: "vs" },
			fragment: { module: bake, entryPoint: "fsC", targets: target },
		}),
		device.createRenderPipelineAsync({
			layout: "auto",
			vertex: { module: shrink, entryPoint: "vs" },
			fragment: { module: shrink, entryPoint: "fs", targets: target },
		}),
	]);
	const sampler = device.createSampler({ minFilter: "linear", magFilter: "linear" });
	const encoder = device.createCommandEncoder();
	for (const [texture, pipeline] of [
		[a, intoA],
		[c, intoC],
	] as const) {
		const view = (level: number) =>
			texture.createView({ baseMipLevel: level, mipLevelCount: 1 });
		for (let level = 0; level < levels; level++) {
			const pass = encoder.beginRenderPass({
				colorAttachments: [{ view: view(level), loadOp: "clear", storeOp: "store" }],
			});
			if (level === 0) pass.setPipeline(pipeline);
			else {
				pass.setPipeline(mip);
				pass.setBindGroup(
					0,
					device.createBindGroup({
						layout: mip.getBindGroupLayout(0),
						entries: [
							{ binding: 0, resource: view(level - 1) },
							{ binding: 1, resource: sampler },
						],
					})
				);
			}
			pass.draw(3);
			pass.end();
		}
	}
	device.queue.submit([encoder.finish()]);
	return { a, c, volume: null };
}

async function bake3d(device: GPUDevice): Promise<GPUTexture> {
	const levels = Math.log2(NOISE_3D) + 1;
	const texture = device.createTexture({
		label: "sky noise 3d",
		size: [NOISE_3D, NOISE_3D, NOISE_3D],
		dimension: "3d",
		format: "rgba8unorm",
		mipLevelCount: levels,
		usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
	});
	const [bake, shrink] = await Promise.all([
		compile(device, "bake 3d", BAKE_3D),
		compile(device, "mip 3d", MIP_3D),
	]);
	const [fill, mip] = await Promise.all([
		device.createComputePipelineAsync({ layout: "auto", compute: { module: bake, entryPoint: "bake" } }),
		device.createComputePipelineAsync({ layout: "auto", compute: { module: shrink, entryPoint: "shrink" } }),
	]);
	const view = (level: number) =>
		texture.createView({ baseMipLevel: level, mipLevelCount: 1 });
	const encoder = device.createCommandEncoder();
	for (let level = 0; level < levels; level++) {
		// (a pass a level: a level that's written can't be read in the same one)
		const pass = encoder.beginComputePass();
		const groups = Math.ceil((NOISE_3D >> level) / 4);
		if (level === 0) {
			pass.setPipeline(fill);
			pass.setBindGroup(
				0,
				device.createBindGroup({
					layout: fill.getBindGroupLayout(0),
					entries: [{ binding: 0, resource: view(0) }],
				})
			);
		} else {
			pass.setPipeline(mip);
			pass.setBindGroup(
				0,
				device.createBindGroup({
					layout: mip.getBindGroupLayout(0),
					entries: [
						{ binding: 0, resource: view(level - 1) },
						{ binding: 1, resource: view(level) },
					],
				})
			);
		}
		pass.dispatchWorkgroups(groups, groups, groups);
		pass.end();
	}
	device.queue.submit([encoder.finish()]);
	return texture;
}

async function noiseFor(device: GPUDevice, volumetric: boolean) {
	let made = noises.get(device);
	if (!made) {
		made = bake2d(device);
		noises.set(device, made);
		made.catch(() => noises.delete(device));
	}
	const noise = await made;
	if (volumetric) noise.volume ??= bake3d(device);
	return { a: noise.a, c: noise.c, volume: volumetric ? await noise.volume! : null };
}

// ---------------------------------------------------------------------------

/**
 * A sky drawn with WebGPU, into a canvas of its own. Takes a moment (the
 * noise is baked and the shaders built, none of it on this thread), and
 * throws if any of that goes wrong.
 */
export async function createGpuSky(device: GPUDevice, level: GpuSkyLevel): Promise<SkyRenderer> {
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("webgpu");
	if (!context) throw new Error("no webgpu canvas context");
	const format = navigator.gpu.getPreferredCanvasFormat();
	context.configure({ device, format, alphaMode: "opaque" });

	const tex = (type: GPUTextureViewDimension = "2d"): GPUBindGroupLayoutEntry["texture"] => ({
		sampleType: "float",
		viewDimension: type,
	});
	const FRAG = GPUShaderStage.FRAGMENT;
	// what every pass reads: the frame's numbers, and the noise
	const sharedLayout = device.createBindGroupLayout({
		entries: [
			{ binding: 0, visibility: FRAG, buffer: { type: "uniform" } },
			{ binding: 1, visibility: FRAG, sampler: { type: "filtering" } },
			{ binding: 2, visibility: FRAG, texture: tex() },
			{ binding: 3, visibility: FRAG, texture: tex() },
			{ binding: 4, visibility: FRAG, texture: tex("3d") },
			{ binding: 5, visibility: FRAG, sampler: { type: "filtering" } },
		],
	});
	// ...and what each reads of the passes before it: so many pictures
	const pictures = (count: number) =>
		device.createBindGroupLayout({
			entries: Array.from({ length: count }, (_, binding) => ({
				binding,
				visibility: FRAG,
				texture: tex(),
			})),
		});
	const cloudLayout = pictures(3);
	const raysLayout = pictures(1);
	const compositeLayout = pictures(4);

	const [noise, probeModule, cloudModule, raysModule, compositeModule] = await Promise.all([
		noiseFor(device, level.volumetric),
		compile(device, "probe", level.volumetric ? PROBE_VOLUME : PROBE_FLAT),
		compile(device, "cloud", level.volumetric ? CLOUD_VOLUME : CLOUD_FLAT),
		level.rays ? compile(device, "rays", RAYS) : null,
		compile(device, "composite", COMPOSITE),
	]);
	const pipeline = (
		label: string,
		module: GPUShaderModule,
		layouts: GPUBindGroupLayout[],
		formats: GPUTextureFormat[]
	) =>
		device.createRenderPipelineAsync({
			label,
			layout: device.createPipelineLayout({ bindGroupLayouts: layouts }),
			vertex: { module, entryPoint: "vs" },
			fragment: { module, entryPoint: "fs", targets: formats.map((f) => ({ format: f })) },
		});
	const [probePipe, cloudPipe, raysPipe, compositePipe] = await Promise.all([
		pipeline("probe", probeModule, [sharedLayout], ["rgba16float"]),
		pipeline("cloud", cloudModule, [sharedLayout, cloudLayout], ["rgba16float", "r16float"]),
		raysModule ? pipeline("rays", raysModule, [sharedLayout, raysLayout], ["r16float"]) : null,
		pipeline("composite", compositeModule, [sharedLayout, compositeLayout], [format]),
	]);

	// ---- what lasts as long as the sky does ----
	const uniforms = new Float32Array(UNIFORM_FLOATS);
	const uniformBuffer = device.createBuffer({
		label: "sky uniforms",
		size: uniforms.byteLength,
		usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
	});
	const USE = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
	const picture = (label: string, w: number, h: number, fmt: GPUTextureFormat) =>
		device.createTexture({ label, size: [w, h], format: fmt, usage: USE });
	const probe = picture("sky probe", 1, 1, "rgba16float");
	const probeView = probe.createView();
	// (medium has no 3D noise: something has to be in its place all the same)
	const blank3d = noise.volume
		? null
		: device.createTexture({
				size: [1, 1, 1],
				dimension: "3d",
				format: "rgba8unorm",
				usage: GPUTextureUsage.TEXTURE_BINDING,
			});
	const shared = device.createBindGroup({
		layout: sharedLayout,
		entries: [
			{ binding: 0, resource: { buffer: uniformBuffer } },
			{
				binding: 1,
				resource: device.createSampler({
					addressModeU: "repeat",
					addressModeV: "repeat",
					addressModeW: "repeat",
					minFilter: "linear",
					magFilter: "linear",
					mipmapFilter: "linear",
				}),
			},
			{ binding: 2, resource: noise.a.createView() },
			{ binding: 3, resource: noise.c.createView() },
			{ binding: 4, resource: (noise.volume ?? blank3d!).createView() },
			{
				binding: 5,
				resource: device.createSampler({ minFilter: "linear", magFilter: "linear" }),
			},
		],
	});

	// ---- what's the size of the canvas: made again when that changes ----
	// The cloud's picture and lightning's share of it, twice over: each frame
	// reads the last one's and writes its own, turn about.
	let clouds: GPUTexture[] = [];
	let flashes: GPUTexture[] = [];
	let rays: GPUTexture | null = null;
	let cloudViews: GPUTextureView[] = [];
	let flashViews: GPUTextureView[] = [];
	let raysView: GPUTextureView | null = null;
	let cloudGroups: GPUBindGroup[] = [];
	let raysGroups: GPUBindGroup[] = [];
	let compositeGroups: GPUBindGroup[] = [];
	let cloudW = 0;
	let cloudH = 0;
	let cloudCssH = 1; // how far down the canvas the cloud's picture reaches
	let raysW = 1;
	let raysH = 1;
	let raysCssH = 1;
	let laidOut = "";
	let smaller = 1; // the governor's: how much smaller than asked the cloud's drawn
	let turn = 0; // which of the pair is this frame's
	let built = 0; // frames laid into the cloud's picture since it was last started afresh
	let count = 0; // frames drawn, ever
	let dead = false;

	const group = (layout: GPUBindGroupLayout, views: GPUTextureView[]) =>
		device.createBindGroup({
			layout,
			entries: views.map((resource, binding) => ({ binding, resource })),
		});

	const layOut = (f: Frame) => {
		const key = `${canvas.width} ${canvas.height} ${f.cssW} ${f.cssH} ${f.winH} ${smaller}`;
		if (key === laidOut) return;
		laidOut = key;
		cloudCssH = Math.min(f.cssH, CLOUD_END * f.winH);
		// (no finer than the canvas it's laid into)
		const s = Math.min(
			level.scale,
			canvas.width / f.cssW,
			Math.sqrt(level.maxPixels / (f.cssW * cloudCssH))
		) * smaller;
		const w = Math.max(1, Math.round(f.cssW * s));
		const h = Math.max(1, Math.round(cloudCssH * s));
		// the rays reach on down to the horizon: that's where they show most
		raysCssH = Math.min(f.cssH, (HORIZON + 0.04) * f.winH);
		const rw = Math.max(1, Math.round((f.cssW * s) / 2));
		const rh = Math.max(1, Math.round((raysCssH * s) / 2));
		if (w === cloudW && h === cloudH && rw === raysW && rh === raysH) return;
		for (const t of [...clouds, ...flashes]) t.destroy();
		rays?.destroy();
		cloudW = w;
		cloudH = h;
		raysW = rw;
		raysH = rh;
		clouds = [0, 1].map((i) => picture(`sky cloud ${i}`, w, h, "rgba16float"));
		flashes = [0, 1].map((i) => picture(`sky flash ${i}`, w, h, "r16float"));
		// (without rays there's still a picture where they'd be: one pixel)
		rays = picture("sky rays", level.rays ? rw : 1, level.rays ? rh : 1, "r16float");
		cloudViews = clouds.map((t) => t.createView());
		flashViews = flashes.map((t) => t.createView());
		raysView = rays.createView();
		cloudGroups = [0, 1].map((i) =>
			group(cloudLayout, [cloudViews[1 - i], flashViews[1 - i], probeView])
		);
		raysGroups = [0, 1].map((i) => group(raysLayout, [cloudViews[i]]));
		compositeGroups = [0, 1].map((i) =>
			group(compositeLayout, [cloudViews[i], flashViews[i], probeView, raysView!])
		);
		built = 0;
	};

	// ---- the card's own account of how long it's taking ----
	const timed = device.features.has("timestamp-query");
	// Three times a frame: as its first pass starts with the cloud, as its
	// last starts, and as that ends. (Not a time for each pass: a card that
	// draws in tiles runs one pass's pixels alongside the next's, and their
	// times overlap. From the first start to the last end is the frame.)
	const queries = timed ? device.createQuerySet({ type: "timestamp", count: 3 }) : null;
	const resolved = timed
		? device.createBuffer({ size: 24, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC })
		: null;
	const readable = timed
		? device.createBuffer({ size: 24, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
		: null;
	let reading = false;
	let gpuMs = 0;
	const recent: number[] = [];
	// It's the cloud that costs. If frames with cloud in them are taking too
	// long, one after another, its picture is made smaller, a step at a time.
	// Never bigger again: a sky that got sharper and blurrier by turns would
	// be worse than one that's a little soft.
	// (And not for a hiccup: it's the middle of a couple of dozen frames
	// that's gone by, and it has to be over twice running, which is a couple
	// of seconds of it. The first frames, with everything still warming up,
	// don't count.)
	let over = 0;
	const govern = (ms: number) => {
		if (count < 30) return;
		recent.push(ms);
		if (recent.length < 24) return;
		const middle = recent.slice().sort((a, b) => a - b)[12];
		recent.length = 0;
		over = middle > BUDGET_MS ? over + 1 : 0;
		if (over >= 2 && smaller > SMALLEST) {
			over = 0;
			smaller = Math.max(SMALLEST, smaller * SHRINK);
			console.debug(
				`[gpu] sky: ${middle.toFixed(1)}ms a frame, so the cloud's drawn at ${Math.round(smaller * 100)}% of its size`
			);
		}
	};

	// (the same few objects every frame, with this frame's views put in)
	const colour = (): GPURenderPassColorAttachment => ({
		view: probeView,
		loadOp: "clear",
		storeOp: "store",
	});
	const probePass: GPURenderPassDescriptor = { colorAttachments: [colour()] };
	const cloudAttachments = [colour(), colour()];
	const cloudPass: GPURenderPassDescriptor = { colorAttachments: cloudAttachments };
	const raysAttachment = colour();
	const raysPass: GPURenderPassDescriptor = { colorAttachments: [raysAttachment] };
	const compositeAttachment = colour();
	const compositePass: GPURenderPassDescriptor = { colorAttachments: [compositeAttachment] };
	// (the colour the canvas is cleared to: the haze under the horizon)
	const clear = { r: 0, g: 0, b: 0, a: 1 };
	compositeAttachment.clearValue = clear;
	if (queries) {
		probePass.timestampWrites = { querySet: queries, beginningOfPassWriteIndex: 0 };
		compositePass.timestampWrites = {
			querySet: queries,
			beginningOfPassWriteIndex: 1,
			endOfPassWriteIndex: 2,
		};
	}

	const put3 = (at: number, c: Rgb, w: number) => {
		uniforms[at] = linear(c[0]);
		uniforms[at + 1] = linear(c[1]);
		uniforms[at + 2] = linear(c[2]);
		uniforms[at + 3] = w;
	};

	return {
		canvas,
		backend: "webgpu",
		alive: () => !dead,

		draw(f: Frame) {
			if (dead) return false;
			layOut(f);
			const { look, nums } = f;
			const u = uniforms;

			// what there is to draw of cloud, and whether it's in sight
			const any =
				nums.lowCover > 0.01 || nums.midCover > 0.01 || nums.highCover > 0.01 || nums.gloom > 0.3;
			if (!any) built = 0;
			const marching = any && f.cloudInView;

			// How much of this frame goes into the cloud's picture. Enough that
			// it keeps up with the cloud as it moves, and no more, so that it's
			// many frames deep; all of it when there's nothing there yet, and
			// an even share of each frame while it's being built up from
			// nothing; and most of it while the sky's changing under it.
			const keeps = f.changing ? 0.05 : 0.34 - 0.2 * nums.windy;
			let share = f.still ? 0 : 1 - Math.exp(-f.dt / keeps);
			if (f.changing) built = Math.min(built, f.still ? 0 : 3);
			share = Math.max(share, 1 / (built + 1));
			const jitter = JITTER[count % JITTER.length];

			const winW = f.winW;
			const winH = f.winH;
			const sunX = (nums.sunX * winW) / winH;
			const moonX = (nums.moonX * winW) / winH;
			const lightX = sunX + (moonX - sunX) * look.byMoon;
			const lightY = nums.sunY + (nums.moonY - nums.sunY) * look.byMoon;
			const onCloud = cloudAt(lightX, lightY, winW, winH);
			// shafts of light: only under a sky with both cloud and gaps in
			// it, and a light worth the name; and the lower the light, the
			// more air its shafts have to show up in
			const lit = look.sunPower + (look.moonPower * nums.moonLit * 0.5 - look.sunPower) * look.byMoon;
			const shafts =
				level.rays && marching
					? lit *
						smooth(0.03, 0.22, nums.cover) *
						(1 - smooth(0.88, 1, nums.lowCover)) *
						(1 - 0.75 * nums.gloom) *
						(1 + 1.2 * smooth(0.5, 0.95, lightY))
					: 0;
			// the deeper the cloud, the more steps up through it
			const steps = Math.round(
				8 + 10 * smooth(0.08, 0.42, nums.thick) + 8 * smooth(0.42, 0.85, nums.thick)
			);

			u[0] = f.cssW;
			u[1] = f.cssH;
			u[2] = winW;
			u[3] = winH;
			u[4] = f.left;
			u[5] = canvas.width / f.cssW;
			u[6] = f.clock;
			u[7] = count;
			u[8] = cloudW;
			u[9] = cloudH;
			u[10] = cloudCssH;
			u[11] = share;
			u[12] = jitter[0];
			u[13] = jitter[1];
			u[14] = (count * 0.61803399) % 1;
			u[15] = any ? 1 : 0;
			u[16] = raysW;
			u[17] = raysH;
			u[18] = raysCssH;
			u[19] = shafts;
			u[20] = f.driftX;
			u[21] = f.driftY;
			u[22] = nums.windy;
			u[23] = nums.thick;
			put3(24, look.zenith, look.sunPower);
			put3(28, look.horizon, look.moonPower);
			put3(32, look.sunside, nums.moonLit);
			put3(36, look.sun, look.byMoon);
			put3(40, look.cloudLit, nums.cover);
			put3(44, look.cloudDark, nums.gloom);
			put3(48, look.fogTint, nums.fog);
			put3(52, look.glow, look.stars);
			u[56] = sunX;
			u[57] = nums.sunY;
			u[58] = moonX;
			u[59] = nums.moonY;
			u[60] = lightX;
			u[61] = lightY;
			u[62] = onCloud[0];
			u[63] = onCloud[1];
			u[64] = nums.lowCover;
			u[65] = nums.puff;
			u[66] = nums.soft;
			u[67] = nums.size;
			u[68] = nums.midCover;
			u[69] = nums.midCells;
			u[70] = nums.highCover;
			u[71] = nums.fibre;
			u[72] = nums.grain;
			u[73] = nums.day;
			u[74] = f.meteor ? f.meteor.t : -1;
			u[75] = f.flashLevel;
			if (f.meteor) {
				u[76] = f.meteor.from[0];
				u[77] = f.meteor.from[1];
				u[78] = f.meteor.to[0];
				u[79] = f.meteor.to[1];
			}
			u[80] = f.flashX;
			u[81] = f.flashY;
			u[84] = steps;
			u[85] = 3;
			device.queue.writeBuffer(uniformBuffer, 0, u);

			const encoder = device.createCommandEncoder();
			if (marching) {
				turn = 1 - turn;
				let pass = encoder.beginRenderPass(probePass);
				pass.setPipeline(probePipe);
				pass.setBindGroup(0, shared);
				pass.draw(3);
				pass.end();

				cloudAttachments[0].view = cloudViews[turn];
				cloudAttachments[1].view = flashViews[turn];
				pass = encoder.beginRenderPass(cloudPass);
				pass.setPipeline(cloudPipe);
				pass.setBindGroup(0, shared);
				pass.setBindGroup(1, cloudGroups[turn]);
				pass.draw(3);
				pass.end();
				built++;

				if (raysPipe && shafts > 0.004) {
					raysAttachment.view = raysView!;
					pass = encoder.beginRenderPass(raysPass);
					pass.setPipeline(raysPipe);
					pass.setBindGroup(0, shared);
					pass.setBindGroup(1, raysGroups[turn]);
					pass.draw(3);
					pass.end();
				}
			}
			// Everything under the horizon is the far haze, all one colour:
			// more than half of a wide window's canvas. That much is filled
			// with the colour as the canvas is cleared, and only the sky
			// above it is drawn. (Not in fog, which has banks in it all the
			// way down.)
			const hazy = nums.fog > 0;
			const skyRows = hazy
				? canvas.height
				: Math.min(
						canvas.height,
						Math.ceil(HORIZON * 1.1 * winH * (canvas.height / f.cssH)) + 1
					);
			if (skyRows < canvas.height) {
				clear.r = hazeOf(look, nums.cover, 0);
				clear.g = hazeOf(look, nums.cover, 1);
				clear.b = hazeOf(look, nums.cover, 2);
			}
			compositeAttachment.view = context.getCurrentTexture().createView();
			const pass = encoder.beginRenderPass(compositePass);
			pass.setPipeline(compositePipe);
			pass.setBindGroup(0, shared);
			pass.setBindGroup(1, compositeGroups[turn]);
			pass.setScissorRect(0, 0, canvas.width, skyRows);
			pass.draw(3);
			pass.end();

			// (the timer's read back a frame at a time, as it's free to be:
			// most frames aren't timed, and none waits on it)
			const timing = queries && !reading;
			if (timing) {
				encoder.resolveQuerySet(queries, 0, 3, resolved!, 0);
				encoder.copyBufferToBuffer(resolved!, 0, readable!, 0, 24);
			}
			device.queue.submit([encoder.finish()]);
			if (timing) {
				reading = true;
				readable!.mapAsync(GPUMapMode.READ).then(
					() => {
						// (the times are 64-bit counts of nanoseconds, read here as
						// two halves each: the build turns Number(a bigint) into
						// +(a bigint), which throws)
						const t = new Uint32Array(readable!.getMappedRange());
						const at = (i: number) => t[i * 2] + t[i * 2 + 1] * 4294967296;
						const ms = (at(2) - at(marching ? 0 : 1)) / 1e6;
						readable!.unmap();
						reading = false;
						// (a timer that's gone backwards, or a frame the machine
						// was asleep through, says nothing)
						if (!(ms >= 0 && ms < 500)) return;
						gpuMs += (ms - gpuMs) * (gpuMs ? 0.1 : 1);
						if (marching) govern(ms);
					},
					() => {
						reading = false;
					}
				);
			}
			count++;
			// more frames, at once, while there's a picture to build up
			return marching && built < (f.still ? SETTLED : 8);
		},

		destroy() {
			if (dead) return;
			dead = true;
			for (const t of [...clouds, ...flashes]) t.destroy();
			rays?.destroy();
			probe.destroy();
			blank3d?.destroy();
			uniformBuffer.destroy();
			queries?.destroy();
			resolved?.destroy();
			readable?.destroy();
			context.unconfigure();
		},

		/** For the console (window.__sky): what's being drawn at what size, and how long it's taking. */
		stats: () => ({
			volumetric: level.volumetric,
			cloud: [cloudW, cloudH],
			cloudScale: smaller,
			rays: level.rays ? [raysW, raysH] : null,
			gpuMs: timed ? +gpuMs.toFixed(2) : null,
			frames: count,
		}),
	} as SkyRenderer;
}
