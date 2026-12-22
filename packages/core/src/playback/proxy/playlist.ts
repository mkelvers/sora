import { Tag } from "./tag";
import type { StreamTargetKind } from "./token";

/** Produces the replacement URI for one upstream resource referenced by a playlist. */
export type PlaylistUriSigner = (url: string, kind: StreamTargetKind) => string;

export const rewrite = (content: string, url: string, sign: PlaylistUriSigner) => {
	const isMaster = /^#EXT-X-(?:STREAM-INF|MEDIA|I-FRAME-STREAM-INF):/mu.test(content);
	let lineKind: StreamTargetKind = "segment";

	if (isMaster) {
		lineKind = "playlist";
	}

	const resolve = (uri: string) => new URL(uri, url).toString();

	return content
		.split(/\r?\n/u)
		.map((line) => {
			const trimmed = line.trim();

			if (!trimmed) {
				return line;
			}

			if (!trimmed.startsWith("#")) {
				return sign(resolve(trimmed), lineKind);
			}

			const kind = new Tag(trimmed).uriKind;

			if (!kind) {
				return line;
			}

			return line.replace(
				/URI="(?<uri>[^"]+)"/u,
				(_match, uri: string) => `URI="${sign(resolve(uri), kind)}"`,
			);
		})
		.join("\n");
};

export const isInLocale = (tag: string, locale: string) =>
	tag.trim().toLowerCase().split("-")[0] === locale.toLowerCase();

export const audioLanguages = (content: string) =>
	content.split(/\r?\n/u).flatMap((line) => {
		const tag = new Tag(line.trim());

		if (!tag.audio) {
			return [];
		}

		return [tag.language ?? ""];
	});

export const withDefaultAudio = (content: string, locale: string) => {
	const lines = content.split(/\r?\n/u);
	const chosen = new Map<string, number>();

	for (const [index, line] of lines.entries()) {
		const tag = new Tag(line.trim());
		const { language } = tag;

		const wanted = tag.audio && language && isInLocale(language, locale) && !chosen.has(tag.group);

		if (wanted) {
			chosen.set(tag.group, index);
		}
	}

	return lines
		.map((line, index) => {
			const tag = new Tag(line.trim());

			if (!tag.audio || !chosen.has(tag.group)) {
				return line;
			}

			let value = "NO";

			if (chosen.get(tag.group) === index) {
				value = "YES";
			}

			return tag.marked(value);
		})
		.join("\n");
};

export const audioUri = (content: string) => {
	const lines = content.split(/\r?\n/u).map((line) => line.trim());

	const variants = lines.flatMap((line, index) => {
		const tag = new Tag(line);

		if (!tag.variant) {
			return [];
		}

		const uri = lines.slice(index + 1).find((next) => next && !next.startsWith("#"));

		if (!uri) {
			return [];
		}

		return [
			{
				tag,
				uri,
			},
		];
	});

	const [lowest] = variants.toSorted((left, right) => left.tag.bandwidth - right.tag.bandwidth);

	if (!lowest) {
		return null;
	}

	const group = lowest.tag.audioGroup;

	const renditions = lines
		.map((line) => new Tag(line))
		.filter((tag) => tag.audio && group !== undefined && tag.group === group);

	const rendition = renditions.find((tag) => tag.isDefault) ?? renditions[0];

	return rendition?.uri ?? lowest.uri;
};
