import { FC } from "dreamland/core";
import type { ProjectCardDetails } from "../Projects";
import { getWebpPath } from "../lib/images";
import { Tile, TileBack, TileFront, TileLabel } from "metro-dreamland";

// A project as a live tile with two faces:
//   the icon view   its glyph on its own colour (ProjectGlyph in
//                   src/Projects.ts) with the years and the one-line pitch,
//                   laid out like Windows Phone 8's iconic tiles: the glyph
//                   beside the text on a wide tile, above it on a square
//                   one, alone on a small one
//   the picture     its thumbnail, the name on a strip along the foot
// The icon view is the face it rests on and the picture is what it turns
// over to while it's pointed at (or has the keyboard's focus), and every so
// often by itself, like a live tile. A featured project rests on its
// picture, captioned, and turns over to a fuller icon view only when it's
// pointed at. One with no picture is the icon view alone and doesn't turn.
// `w` x `h` is its size in tile units, `pw` x `ph` the same on the home
// page's phone layout; `small` tiles are the glyph and the name, no more.
// Styles: "Tiles" in metro-dreamland/metro.css, "Projects" in src/style.css.
function ProjectTile(
	this: FC<{
		project: ProjectCardDetails;
		w?: number;
		h?: number;
		pw?: number;
		ph?: number;
		eager?: boolean;
		small?: boolean;
	}>
) {
	const project = this.project;
	const slug = project.lastPathComponent;
	const thumbnail = project.getThumbnailPath();
	const thumbnailWebp = getWebpPath(thumbnail);
	const years =
		typeof project.endYear === "number"
			? project.endYear === project.startYear
				? `${project.startYear}`
				: `${project.startYear} — ${project.endYear}`
			: `${project.startYear} — present`;
	const w = this.w ?? 2;
	const h = this.h ?? 1;
	const imageFirst = !!project.featured;
	// the picture is on show from the start (featured) or is the hidden
	// face; either way it's wanted soon, but a hidden one can wait its turn
	const loading = this.eager && imageFirst ? "eager" : "lazy";

	// a featured tile is big enough to say more: on its icon view, the
	// write-up (as much as fits) and where it goes (the project page has the
	// links themselves; a link can't sit inside the tile's own)
	const details = imageFirst && !this.small;

	const iconView = (
		<span class="project-iconic" data-glyph={project.glyph.icon}>
			<span class="project-iconic-body">
				<span class="project-glyph material-symbols" aria-hidden="true">
					{project.glyph.icon}
				</span>
				{this.small ? (
					<TileLabel data-m-keep={`project-title:${slug}`}>
						{project.title}
					</TileLabel>
				) : (
					<>
						<span class="project-info">
							<span class="project-title" data-m-keep={`project-title:${slug}`}>
								{project.title}
							</span>
							<span class="project-description">{project.blurb}</span>
							{details ? (
								<span class="project-more" aria-hidden="true">
									{project.largeDesc}
								</span>
							) : (
								false
							)}
						</span>
						{details && project.links?.length ? (
							<span class="project-links" aria-hidden="true">
								{project.links.map((link) => (
									<span class="project-link">
										<span class="material-symbols" aria-hidden="true">
											{link.icon || "link"}
										</span>
										{link.name}
									</span>
								))}
							</span>
						) : (
							false
						)}
						<span class="project-year">
							{years}
							{project.featured ? (
								<span class="featured-indicator">
									<span class="material-symbols" aria-hidden="true">
										trophy
									</span>
									featured
								</span>
							) : (
								false
							)}
							{project.agentDriven ? (
								<span class="agent-indicator">
									<span class="material-symbols" aria-hidden="true">
										smart_toy
									</span>
									Agent-driven
								</span>
							) : (
								false
							)}
						</span>
					</>
				)}
			</span>
		</span>
	);

	// (the picture's face is left out for screen readers: the icon view
	// says all of it, and the picture has nothing to say, alt="")
	const picture = thumbnail ? (
		<>
			<picture class="tile-image" data-m-keep={`project:${slug}`}>
				{thumbnailWebp ? (
					<source type="image/webp" srcset={thumbnailWebp} />
				) : (
					false
				)}
				<img src={thumbnail} alt="" loading={loading} />
			</picture>
			{details ? (
				// a featured tile rests on its picture, so the picture says
				// what it is: the name large, and under it the icon, the years
				// and the pitch
				<span class="tile-label project-caption">
					<span
						class="project-caption-title"
						data-m-keep={`project-title:${slug}`}
					>
						{project.title}
					</span>
					<span class="project-caption-meta">
						<span class="material-symbols" aria-hidden="true">
							{project.glyph.icon}
						</span>
						<span class="project-caption-years">{years}</span>
						<span class="project-caption-blurb">{project.blurb}</span>
					</span>
				</span>
			) : (
				<TileLabel data-m-keep={`project-title:${slug}`}>
					{project.title}
				</TileLabel>
			)}
		</>
	) : (
		false
	);

	const cls = `project-tile${this.small ? " small" : ""}${w >= 4 ? " large" : ""}`;
	const size = { w, h, pw: this.pw ?? w, ph: this.ph ?? h };

	if (!picture)
		return (
			<Tile
				to={`/projects/${slug}`}
				class={cls}
				color={project.glyph.color}
				{...size}
			>
				{iconView}
			</Tile>
		);

	// (not metro-dreamland's `flip`: these turn away from the pointer, and
	// only the icon-first ones turn over by themselves now and then. The
	// faces and .is-flipped are its, so the rest of it, continuum in
	// particular, still knows which one is showing: src/lib/projectTiles.ts)
	return (
		<Tile
			to={`/projects/${slug}`}
			class={`${cls} ${imageFirst ? "picture-first" : "icon-first"}`}
			{...size}
			data-project-flip
		>
			<span class="tile-flipper">
				{imageFirst ? (
					<>
						<TileFront class="project-picture" aria-hidden="true">
							{picture}
						</TileFront>
						<TileBack color={project.glyph.color}>{iconView}</TileBack>
					</>
				) : (
					<>
						<TileFront color={project.glyph.color}>{iconView}</TileFront>
						<TileBack class="project-picture" aria-hidden="true">
							{picture}
						</TileBack>
					</>
				)}
			</span>
		</Tile>
	);
}

export default ProjectTile;
