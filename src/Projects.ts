// A Metro icon name (scripts/icon-font) and one of metro-dreamland's tile
// colours ("cobalt", "teal", ...: "colours" in its metro.css)
export type ProjectGlyph = { icon: string; color: string };

export class ProjectCardDetails {
	assetName: string | undefined;
	title: string;
	blurb: string;
	startYear: number;
	endYear?: number;
	largeDesc: string;
	links?: { name: string; url: string; icon?: string }[];
	hasHighRes: boolean;
	featured?: boolean;
	featuredPosition?: number | undefined;
	lastPathComponent: string;
	agentDriven: boolean;
	/** Its icon view: a glyph on a tile colour (every project has one) */
	glyph: ProjectGlyph;

	constructor(
		assetName: string | undefined,
		title: string,
		blurb: string,
		largeDesc: string | undefined,
		startYear: number,
		endYear?: number,
		links?: { name: string; url: string; icon?: string }[],
		hasHighRes: boolean = false,
		featured?: boolean,
		featuredPosition?: number | undefined,
		lastPathComponent?: string,
		agentDriven: boolean = false,
		glyph: ProjectGlyph = { icon: "code", color: "steel" }
	) {
		this.assetName = assetName;
		this.title = title;
		this.blurb = blurb;
		this.startYear = startYear;
		this.endYear = endYear;
		this.largeDesc = largeDesc || blurb;
		this.links = links;
		this.hasHighRes = hasHighRes;
		this.featured = featured;
		this.featuredPosition = featuredPosition;
		this.lastPathComponent =
			lastPathComponent ||
			title
				.toLowerCase()
				.replace(/\s+/g, "-")
				.replace(/[^\w-]/g, "");
		this.agentDriven = agentDriven;
		this.glyph = glyph;
	}

	/**
	 * Returns the path to the low-resolution thumbnail in /project-thumbnails.
	 * Returns undefined if no asset is associated with this project.
	 */
	getThumbnailPath(): string | undefined {
		if (!this.assetName) return undefined;
		return `/project-thumbnails/${this.assetName}`;
	}

	/**
	 * Returns the path to the high-resolution image in /project-images.
	 * Falls back to the thumbnail path if no high-res asset exists.
	 * Returns undefined if no asset is associated with this project.
	 */
	getImagePath(): string | undefined {
		if (!this.assetName) return undefined;
		if (!this.hasHighRes) return this.getThumbnailPath();
		return `/project-images/${this.assetName}`;
	}
}

export const projects = [
	new ProjectCardDetails(
		"celeste-vita.jpg",
		"celeste-vita",
		"Port of Celeste to the PS Vita",
		"A homebrew port of Celeste 1.4 to the PlayStation Vita, built only with the open vitasdk toolchain. It runs the game's original .NET assemblies on a port of the Mono runtime to the Vita, with a new FNA3D graphics driver written directly against the Vita's GXM API. It's playable on retail hardware, though the densest rooms still run well below 30 fps. The repository contains no game code or assets: you supply your own copy of Celeste, and it converts the assets on the Vita the first time it runs.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/celeste-vita",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "landscape", color: "red" }
	),
	new ProjectCardDetails(
		undefined,
		"despecialized",
		"Browser-based alternative to Specialized's Turbo Studio",
		"despecialized is an unofficial, browser-based alternative to Specialized's dealer software (Turbo Studio) for Turbo e-bikes with the MasterMind TCD-W 2 display. It talks to the display over USB-C with WebHID, so you can service your own bike without a dealer account: an overview with diagnostics, battery health, ride settings with JSON backup and restore, and motor calibration. The assist cutoff can be raised via the wheel circumference method, and a command console with low-level motor writes sits behind an expert mode. It's tested on a 2026 Turbo Vado 2 5.0 only.",
		2026,
		2026,
		[
			{
				name: "Try it out",
				url: "https://bomberfish.github.io/despecialized/",
				icon: "globe",
			},
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/despecialized",
				icon: "code",
			},
			{
				name: "Writeup",
				url: "https://bomberfish.ca/blog/specialized-unlock",
				icon: "article",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "electric_bike", color: "green" }
	),
	new ProjectCardDetails(
		"vortex.webp",
		"vortex",
		"Desktop viewer for the AT Protocol firehose",
		"vortex is a desktop app for watching Bluesky and the AT Protocol network live, written in Rust with GPUI. It reads Jetstream, the raw relay firehose, Spacedust's backlinks, and the PLC directory as one event stream, filters it with a query language compiled to a fast matcher, and can inspect any account or record in detail.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/vortex",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "cyclone", color: "cyan" }
	),
	new ProjectCardDetails(
		undefined,
		"metro-dreamland",
		"Metro component library for dreamland.js",
		"metro-dreamland is a component library that recreates the Metro design language of Windows Phone 7/8 and Windows 8 for dreamland.js, including pivots, panoramas, live tiles, and their animations. Measurements and timings follow Microsoft's own SDK resources and control templates wherever possible. It started as part of this website, which still uses it.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/metro-dreamland",
				icon: "code",
			},
			{
				name: "Showcase",
				url: "https://github.com/bomberfish/metro-dreamland-showcase",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "tiles", color: "cobalt" }
	),
	new ProjectCardDetails(
		"metalgldrv.jpg",
		"metalgldrv",
		"OpenGL 4.6 driver written on Metal 4",
		"metalgldrv is an OpenGL 4.6 driver for Apple platforms on top of Metal 4, with its own GLSL to Metal Shading Language compiler and no Mesa code. It passes the public Khronos OpenGL 4.6 conformance tests with no failures, and runs Minecraft: Java Edition (including shader packs) on macOS and iPadOS, as well as Windows OpenGL games like DOOM (2016) through CrossOver, which otherwise can't go past Apple's OpenGL 4.1.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/metalgldrv",
				icon: "code",
			},
			{
				name: "Demo Video",
				url: "https://www.youtube.com/watch?v=2mmQ1auv8GU",
				icon: "play_circle",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "memory", color: "steel" }
	),
	new ProjectCardDetails(
		"metal189.webp",
		"metal189",
		"Native Metal renderer for Minecraft 1.8.9",
		"metal189 is a Forge mod that replaces Minecraft 1.8.9's OpenGL renderer on macOS with a native Metal engine. Its baseline renderer matches vanilla's output exactly at over ten times the frame rate of Apple's OpenGL driver in my testing, and it also has an optional deferred PBR shader pipeline and hardware ray-traced shadows, reflections, and global illumination on newer Apple silicon. It's meant as an OptiFine replacement for Macs.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/metal189",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "deployed_code", color: "green" }
	),
	new ProjectCardDetails(
		undefined,
		"Glasstodon",
		"Mastodon client for Google Glass",
		"Glasstodon is a Mastodon client for Google Glass Explorer Edition, written in Java with the Glass Development Kit. You sign in by scanning a QR code from its companion website with Glass's camera, and your timeline shows up as Glass cards with infinite scroll.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/Glasstodon",
				icon: "code",
			},
			{
				name: "Website",
				url: "https://glasstodon.bomberfish.ca",
				icon: "globe",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "visibility", color: "violet" }
	),
	new ProjectCardDetails(
		"coal-alarm.webp",
		"Coal Alarm!",
		"Entry for Hack Club Campfire",
		"A maze/puzzle game where you play as a coal miner trying to get coal out from underground while avoiding the tuff mangos. Built with Raylib and compiled to WebAssembly with Emscripten, for Hack Club's Campfire game jam, where it won first place.",
		2026,
		2026,
		[
			{
				name: "Play on itch.io",
				url: "https://bomberfish.itch.io/coal-alarm",
				icon: "stadia_controller",
			},
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/coal-alarm",
				icon: "code",
			},
			{
				name: "About Campfire",
				url: "https://campfire.hackclub.com/",
				icon: "info",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "alarm", color: "brown" }
	),
	new ProjectCardDetails(
		"tar.webp",
		"tar",
		"Mastodon web client for e-ink devices",
		"tar is a lightweight Mastodon web client optimized for e-ink screens, aimed at Kindles on current firmware. It's built with dreamland.js and keeps to plain black and white so it stays readable on a slow-refreshing display. It has the home, local, and federated timelines, notifications, profiles, and bookmarks. It's still experimental: posting and viewing replies haven't been added yet.",
		2026,
		2026,
		[
			{
				name: "Try it out",
				url: "https://tar.bomberfish.ca",
				icon: "globe",
			},
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/tar",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "menu_book", color: "taupe" }
	),
	new ProjectCardDetails(
		"webshot.jpg",
		"Webshot",
		"Port of OneShot to WebAssembly",
		"Webshot is a port of OneShot: World Machine Edition to WebAssembly. Like Webleste and fez-wasm, it leverages WebAssembly support in .NET and FNA to run the game in a web browser. I collaborated with r58Playz (who did the initial port), and I worked on the browser frontend as well as a few runtime patches to the game's C# codebase.",
		2026,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/MercuryWorkshop/webshot",
				icon: "code",
			},
			{
				name: "Demo",
				url: "https://oneshot.r58playz.dev",
				icon: "stadia_controller",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "lightbulb", color: "mauve" }
	),
	new ProjectCardDetails(
		undefined,
		"browser.js",
		"Tab and UI work on Puter's web browser",
		"browser.js is Puter's highly configurable browser environment for the web. During my time at Puter I mostly worked on its interface: I added vertical tabs, with a Chromium-style hybrid sidebar, an Arc-style fully vertical mode with the address bar in the sidebar, and the option to put the tab bar on either side, along with pinned tabs, reworked tab hover cards and animations, theming, and keyboard accessibility. I'm also working on letting the hybrid sidebar collapse to a strip of favicons that expands over the page on hover.",
		2025,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/HeyPuter/browser.js",
				icon: "code",
			},
			{
				name: "Try it out",
				url: "https://puter.com/app/browser",
				icon: "globe",
			},
			{
				name: "Tab Layouts Video",
				url: "https://youtu.be/8yHV8iwGfuI",
				icon: "play_circle",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "public", color: "teal" }
  ),
  new ProjectCardDetails(
		"qs.jpg",
		"QuickSign",
		"iOS Sideloading App",
		"In late 2024 I joined the development team of QuickSign, an app to sign sideloaded iOS apps. Development was paused for the second half of 2025 due to various App Store policy changes, but resumed in early 2026 due to a renewed need for sideloading solutions.",
		2024,
		2026,
		[
			{
				name: "Website",
				url: "https://quicksignteam.github.io",
			},
			{
				name: "Official Twitter",
				url: "https://twitter.com/QuickSigniOS",
				icon: "alternate_email",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "signature", color: "violet" }
	),
	new ProjectCardDetails(
		undefined,
		"Pachyderm",
		"Native Mastodon client for iOS",
		"Pachyderm is a Mastodon client for iOS written in SwiftUI, with no third-party dependencies. It has a home timeline with streaming updates, notifications with unread tracking, a compose view, and its own emoji and post markup parsing.",
		2025,
		2026,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/Pachyderm",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		true,
		{ icon: "forum", color: "indigo" }
	),
	new ProjectCardDetails(
		"steed.jpg",
		"Steed",
		"Entry for Hack Club Daydream",
		"A simple platformer game where sacrifices must be made, built using C++ and Raylib. Made for Hack Club's Daydream Game Jam.",
		2025,
		2025,
		[
			{
				name: "Play on itch.io",
				url: "https://bomberfish.itch.io/steed",
				icon: "stadia_controller",
			},
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/steed",
				icon: "code",
			},
			{
				name: "About Daydream",
				url: "https://daydream.hackclub.com/",
				icon: "info",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "chess_knight", color: "olive" }
	),
	new ProjectCardDetails(
		"pspleste.jpg",
		"PSPleste",
		"Port of Celeste Classic to the PSP",
		"A port of Celeste Classic to the PSP written in Rust, using rustic-mountain and rust-psp. I made this to learn Rust.",
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/PSPleste",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "mountain_flag", color: "violet" }
	),
	new ProjectCardDetails(
		"ffmpreg.jpg",
		"FFmpreg",
		"FFmpeg GUI for iOS",
		undefined,
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/FFmpreg",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "movie", color: "emerald" }
	),
	new ProjectCardDetails(
		"converge.jpg",
		"Converge",
		"SwiftUI wrapper for Wine on macOS",
		"A simple, lightweight SwiftUI wrapper for Wine on macOS.",
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/Converge",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "wine_bar", color: "crimson" }
	),
	new ProjectCardDetails(
		"transcribe.jpg",
		"Transcribe",
		"Streaming service playlist transfer tool",
		"A work-in-progress web application to transfer playlists between music streaming services. Currently only supports YouTube Music and Apple Music.",
		2025,
		2025,
		[
			{
				name: "Try it out",
				url: "https://bomberfish.ca/Transcribe",
			},
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/Transcribe",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "queue_music", color: "magenta" }
	),
	new ProjectCardDetails(
		"pollux.jpg",
		"Pollux",
		"Chrome extension for on-device LLMs",
		"A Chrome extension that uses on-device AI to answer questions about the current page.",
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/Pollux",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "extension", color: "cobalt" }
	),
	new ProjectCardDetails(
		"mergeflow.jpg",
		"MergeFlow",
		"Gemini-powered Git merge conflict resolution",
		"In early 2025, me and a small team created MergeFlow, a smart Git merge conflict resolution tool powered by Gemini. Based on the conflict markers in the code, it automatically resolves merge conflicts, making development workflows faster and more efficient. The program was created for Hack Canada 2025.",
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/MergeFlow",
				icon: "code",
			},
			{
				name: "Demo Video",
				url: "https://www.youtube.com/watch?v=EkSgNgF8pcU",
				icon: "play_circle",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "merge", color: "teal" }
	),
	new ProjectCardDetails(
		"voltaire.jpg",
		"Voltaire",
		"Snazzy local LLM inference app for iOS",
		"Voltaire runs popular LLMs, including DeepSeek R1, LLaMa 3, and others, locally on iOS devices.",
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/Voltaire",
				icon: "code",
			},
			{
				name: "Demo Video",
				url: "https://youtube.com/watch?v=MipHd-EP9ok",
				icon: "play_circle",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "lightning_bolt", color: "orange" }
	),
	new ProjectCardDetails(
		"fez.jpg",
		"fez-wasm",
		"Port of Fez (2012) to WebAssembly",
		"fez-wasm was an attempt to port Fez to WebAssembly. Fez is a puzzle-platformer first released in 2012. The webport was abandoned due to various technical limitations. However, I learned a lot about WebAssembly and .NET during the process.",
		2025,
		2025,
		[
			{
				name: "GitHub",
				url: "https://github.com/BomberFish/fez-wasm",
				icon: "code",
			},
			{
				name: "Demo",
				url: "https://fez.bomberfish.ca",
				icon: "stadia_controller",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "3d_rotation", color: "red" }
	),
	new ProjectCardDetails(
		"mammut.jpg",
		"Mammut",
		"Lightweight Mastodon web client",
		"A minimalistic, lightweight, highly-compatible, and no-frills Mastodon client written in vanilla JS.",
		2024,
		2025,
		[
			{
				name: "Try it out",
				url: "https://mammut.bomberfish.ca",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "alternate_email", color: "cyan" }
	),
	new ProjectCardDetails(
		undefined,
		"kdoom",
		"DOOM for the Amazon Kindle",
		"kdoom is a port of DOOM to jailbroken Amazon Kindles, based on fbDOOM and using FBInk to draw to the e-ink display. I worked out which e-ink waveform to draw the game with, added touch controls, and packaged it as a KUAL extension, with builds for both older soft-float and newer hard-float firmware.",
		2024,
		2024,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/kdoom",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "skull", color: "crimson" }
	),
	new ProjectCardDetails(
		"celeste.jpg",
		"Webleste",
		"Port of Celeste (2018) to WebAssembly",
		"Webleste (formerly celeste-wasm) is a port of the popular platformer game Celeste to WebAssembly. I was responsible for the browser frontend during its initial development in May 2024, and with the development of version 2.0 in April 2025. It is a complete port of the game, using experimental WASM support in .NET and the FNA game engine. I worked with my fellow colleagues at Mercury Workshop to help with porting the game. The port also gained lots of attention from a Hackaday article written about it.",
		2024,
		2025,
		[
			{
				name: "Play",
				url: "https://celeste.r58playz.dev",
				icon: "stadia_controller",
			},
			{
				name: "Writeup",
				url: "https://velzie.rip/blog/celeste-wasm",
				icon: "article",
			},
			{
				name: "Hackaday Article",
				url: "https://hackaday.com/2025/10/17/a-new-golden-age-of-browser-games/",
				icon: "article",
			},
			{
				name: "GitHub",
				url: "https://github.com/MercuryWorkshop/celeste-wasm",
				icon: "code",
			},
		],
		false,
		true,
		0,
		undefined,
		false,
		{ icon: "filter_hdr", color: "magenta" }
	),
	new ProjectCardDetails(
		"anura.jpg",
		"AnuraOS",
		"Contributor to webOS since v2.x",
		"AnuraOS is a next-gen webOS and development environment with full Linux emulation. That is to say, a full desktop environment running locally in your browser, with x86 Linux emulation. I've been making various contributions since March 2024, most of which reworked various parts of the UI. AnuraOS 2.0, which contains my contributions, was released in November 2024.",
		2024,
		2024,
		[
			{
				name: "Use Anura",
				url: "https://anura.pro",
				icon: "globe",
			},
		],
		true,
		true,
		4,
		undefined,
		false,
		{ icon: "desktop_windows", color: "indigo" }
	),
	new ProjectCardDetails(
		"mandelapro.jpg",
		"Mandela Pro",
		"Cancelled customization app",
		"Mandela Pro was a cancelled iOS customization app I created solo in early 2024. It was intended for iOS 16.0-17.0, but was cancelled due to the release of Dopamine 2.0 for 16.x versions and the lack of interest for iOS 17.0.",
		2024,
		2024,
		[],
		true,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "auto_fix_high", color: "mauve" }
	),
	new ProjectCardDetails(
		"SSC2024_Social_Static_16x9.jpg",
		"Swift Student Challenge",
		"2024 Competition Winner",
		"In early 2024, I won the Swift Student Challenge, a programming competition run by Apple. My winning submission was a carbon footprint calculator.",
		2024,
		2024,
		[],
		true,
		true,
		3,
		undefined,
		false,
		{ icon: "trophy", color: "orange" }
	),
	new ProjectCardDetails(
		"dssos.jpg",
		"dssOS",
		"Live dev environment for ChromeOS devices",
		"dssOS was one of my first projects involving ChromeOS, and was a live development environment for ChromeOS devices. It used a modified diagnostic tool to boot into a Linux chroot, which you could use for programming. dssOS was created in November 2023.",
		2023,
		2023,
		[
			{
				name: "Website",
				url: "https://bomberfish.ca/dssOS/",
			},
		],
		true,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "terminal", color: "green" }
	),
	new ProjectCardDetails(
		undefined,
		"SwiftTop",
		"Task manager for iOS, written in SwiftUI",
		"SwiftTop is a task manager for iOS (and, experimentally, macOS) written in SwiftUI and inspired by CocoaTop. It lists and kills processes, shows details like the app bundle a process belongs to and its loaded dylibs, and displays system resource usage. It's distributed through TrollStore.",
		2023,
		2024,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/SwiftTop",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "speed_high", color: "orange" }
	),
	new ProjectCardDetails(
		undefined,
		"Infrared",
		"Web proxy running on Cloudflare Workers",
		"Infrared is a web proxy that runs on Cloudflare Workers, implementing the TompHTTP Bare Server standard so that standard proxy frontends like Ultraviolet can use it. It followed Superposition, an earlier proof-of-concept of mine, and I wrote about building both on my blog.",
		2023,
		2023,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/Infrared",
				icon: "code",
			},
			{
				name: "Writeup",
				url: "https://bomberfish.ca/blog/cf-workers-proxy-part-2",
				icon: "article",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "cloud", color: "red" }
	),
	new ProjectCardDetails(
		"picasso.jpg",
		"Picasso",
		"iOS customization app with 100k+ peak MAU",
		"Picasso was a customization app for iOS 15.0-17.0, taking advantage of various security vulnerabilities to allow for deep customization. At its peak, it had over 100,000 monthly active users. I worked with sourcelocation to develop it, and it was first released in August 2023 on our own fully-custom third-party marketplace separate from Apple's App Store.",
		2023,
		2024,
		[
			{
				name: "Source Release",
				url: "https://github.com/sourcelocation/Picasso-v3",
				icon: "code",
			},
			{
				name: "Discord",
				url: "https://discord.gg/b6bwaDK2VZ",
				icon: "chat",
			},
		],
		true,
		true,
		1,
		undefined,
		false,
		{ icon: "palette", color: "cobalt" }
	),
	new ProjectCardDetails(
		"appcommander.jpg",
		"AppCommander",
		"App Manager for iOS 15.0-18.4",
		"AppCommander (v1.x) was an app manager for iOS 15.0-16.1.2, and allowed the user to perform advanced app management using a sandbox escape that utilized the MacDirtyCow vunerability. Some key features included creating app backups, exporting IPA files, clearing app caches, and more. AppCommander 1.0.0 was released in July 2023.",
		2022,
		2023,
		[
			{
				name: "Source Code (v1)",
				url: "https://github.com/BomberFish/AppCommander-legacy",
				icon: "code",
			},
			{
				name: "Source Code (v2)",
				url: "https://github.com/BomberFish/AppCommander",
				icon: "code",
			},
		],
		true,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "apps", color: "steel" }
	),
	new ProjectCardDetails(
		undefined,
		"Whitelist",
		"Removes the enterprise app blacklist on iOS",
		"Whitelist was an iOS app for iOS 15.0-16.1.2 that used the MacDirtyCow vulnerability to clear the system's blacklist of revoked enterprise certificates, so that blocked enterprise-signed apps would open again. Its releases were downloaded over 37,000 times, and I later brought the same tool into Cowabunga.",
		2023,
		2023,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/Whitelist",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "lock_open", color: "emerald" }
	),
	new ProjectCardDetails(
		undefined,
		"ControlConfig",
		"Control Center customization for iOS",
		"ControlConfig is an iOS app for changing what Control Center modules do and how they look, using the MacDirtyCow vulnerability. I co-developed it with f1shy-dev in early 2023, working mainly on the interface, including the app picker and module context menus.",
		2023,
		2023,
		[
			{
				name: "GitHub",
				url: "https://github.com/f1shy-dev/ControlConfig",
				icon: "code",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "settings", color: "cyan" }
	),
	new ProjectCardDetails(
		undefined,
		"Mandela",
		"My first iOS customization app",
		"Mandela was my first iOS customization app, built in early 2023 on the MacDirtyCow vulnerability for iOS versions below 16.2, with no jailbreak required. It could change the carrier name, screen resolution, device type, and displayed software version, among other tweaks.",
		2023,
		2023,
		[
			{
				name: "GitHub",
				url: "https://github.com/bomberfish/Mandela-Legacy",
				icon: "code",
			},
			{
				name: "Website",
				url: "https://mandela.bomberfish.ca",
			},
		],
		false,
		undefined,
		undefined,
		undefined,
		false,
		{ icon: "brush", color: "magenta" }
	),
	new ProjectCardDetails(
		"cowabunga.jpg",
		"Cowabunga",
		"Major contributor to customization app",
		"Cowabunga was a major project I contributed to in 2023. It was a customization app for iOS 14.0-16.1.2, using the CVE-2022-46689 vunerability to allow for deep customization. My contributions included adding tools such as an enterprise certificate blacklist remover, and a tool to remove the three-app limit on developer-signed apps.",
		2022,
		2023,
		[
			{
				name: "Source Code",
				url: "https://github.com/leminlimez/Cowabunga",
				icon: "code",
			},
			{
				name: "Website",
				url: "https://cowabun.ga",
			},
			{
				name: "Discord",
				url: "https://discord.gg/cowabunga",
				icon: "chat",
			},
		],
		true,
		true,
		5,
		undefined,
		false,
		{ icon: "surfing", color: "teal" }
	),
]
