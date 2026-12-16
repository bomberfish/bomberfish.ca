// Let the browser scroll settled weather along with the surface beneath
// it, even between animation frames. On the start screen the panorama
// scrolls independently, so its inner strip owns the layer instead.
export const MARGIN = 128;

export function createSettledLayer() {
	const layer = document.createElement("div");
	layer.className = "weather-settled";
	layer.setAttribute("aria-hidden", "true");
	const canvas = document.createElement("canvas");
	layer.appendChild(canvas);
	const ctx = canvas.getContext("2d")!;
	const background = document.querySelector(".page-bg") ?? document.body;

	return {
		attach(pano: Element | null) {
			const parent = pano?.querySelector(".pano-inner") ?? background;
			if (parent !== layer.parentElement) parent.appendChild(layer);
		},
		// A window onto the page, in whole blocks so small scrolls don't
		// have to reposition it. Leave some snow already drawn past the
		// edge. The bitmap stays bounded even on a very long page.
		begin(width: number, height: number, dpr: number) {
			const rect = layer.getBoundingClientRect();
			const padX = rect.width > width + 1 ? MARGIN : 0;
			const padY = rect.height > height + 1 ? MARGIN : 0;
			const x = padX ? -Math.round(rect.left / MARGIN) * MARGIN - padX : 0;
			const y = padY ? -Math.round(rect.top / MARGIN) * MARGIN - padY : 0;
			const w = width + padX * 2;
			const h = height + padY * 2;
			if (
				canvas.width !== Math.round(w * dpr) ||
				canvas.height !== Math.round(h * dpr)
			) {
				canvas.width = Math.round(w * dpr);
				canvas.height = Math.round(h * dpr);
				canvas.style.width = w + "px";
				canvas.style.height = h + "px";
			}
			canvas.style.left = x + "px";
			canvas.style.top = y + "px";
			ctx.resetTransform();
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			ctx.setTransform(
				dpr,
				0,
				0,
				dpr,
				-(rect.left + x) * dpr,
				-(rect.top + y) * dpr
			);
			return ctx;
		},
		remove() {
			layer.remove();
			canvas.width = canvas.height = 0;
		},
	};
}
