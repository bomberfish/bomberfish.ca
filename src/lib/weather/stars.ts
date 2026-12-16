// One list of stars for both renderers. Positions are continuous, in window
// heights about the centre line. The extra sky to either side is for the
// panorama and wide screens. Cropping it leaves the same stars in place
// across resizes and quality changes.
let catalogue: Float32Array<ArrayBuffer> | undefined;

export function stars() {
	if (catalogue) return catalogue;
	let seed = 0x9e3779b9;
	const random = () => {
		seed ^= seed << 13;
		seed ^= seed >>> 17;
		seed ^= seed << 5;
		return (seed >>> 0) / 4294967296;
	};
	const normal = () =>
		Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
	const data: number[] = [];
	const add = (x: number, y: number, flux: number) => {
		if (y < -0.02 || y > 1.02) return;
		// A small, nearly constant point spread. Bright stars mostly get
		// brighter, with just a little more light in the wings.
		// Only the very brightest stars have a luminous halo.
		flux *= 1 + 0.42 * flux;
		const sigma = 0.32 + 0.22 * Math.sqrt(flux);
		const warmth = random() ** 2;
		data.push(
			x,
			y,
			sigma,
			flux,
			0.61 + 0.72 * warmth,
			0.8 + 0.14 * warmth,
			1.18 - 0.71 * warmth,
			random() * Math.PI * 2
		);
	};

	// Field stars. The long tail in brightness leaves only a handful
	// bright enough to bloom, and occasional pairs close enough to merge.
	for (let i = 0; i < 9200; i++) {
		add(
			random() * 4 - 1.6,
			random() * 1.04 - 0.02,
			0.012 / (0.027 + random()) ** 1.38
		);
	}
	// The plane of the Milky Way, with loose associations along its
	// length. The shaders add the light too faint to resolve and the
	// intervening dust at the same incline.
	for (let i = 0; i < 400; i++) {
		const x = random() * 2.8 - 1.4;
		const y = 0.31 - x * 0.64 + normal() * 0.115;
		const spread = 0.006 + random() ** 2 * 0.14;
		const count = 6 + random() ** 2 * 65;
		for (let j = 0; j < count; j++) {
			add(
				x + normal() * spread,
				y + normal() * spread,
				0.004 + 0.072 * random() ** 6
			);
		}
	}
	catalogue = new Float32Array(data);
	return catalogue;
}
