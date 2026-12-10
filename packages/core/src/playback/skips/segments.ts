import { second, defined } from "@sora/shared";

import { unwrapDisguised } from "../proxy/segment";
import { readTarget, mirrorsFor } from "../proxy/upstream";

/** The playlist listing a stream's segments: the lowest bitrate variant of a master playlist. */
export const mediaPlaylist = async (url: string, headers: Record<string, string>) => {
	const master = await readTarget({
		accountId: "",
		expiresAt: 0,
		headers,
		kind: "playlist",
		mirrors: [],
		url,
	});

	const text = new TextDecoder().decode(master.bytes);

	const variants = [
		...text.matchAll(/^#EXT-X-STREAM-INF:(?<attributes>[^\n]*)\n\s*(?<uri>[^#\s][^\n]*)/gmu),
	].map(([, attributes, uri]) => ({
		bandwidth: Number(
			/BANDWIDTH=(?<bandwidth>\d+)/u.exec(defined(attributes))?.[1] ?? Number.POSITIVE_INFINITY,
		),
		url: new URL(defined(uri).trim(), master.url).toString(),
	}));

	const [lowest] = variants.toSorted((a, b) => a.bandwidth - b.bandwidth);

	if (!lowest) {
		return {
			text,
			url: master.url,
		};
	}

	const media = await readTarget({
		accountId: "",
		expiresAt: 0,
		headers,
		kind: "playlist",
		mirrors: mirrorsFor(lowest.url, master.url),
		url: lowest.url,
	});

	return {
		text: new TextDecoder().decode(media.bytes),
		url: media.url,
	};
};

/** A segment's bytes, unwrapped from any image it is disguised as, tried a few times before failing. */
export const readWithRetries = async (
	url: string,
	playlistUrl: string,
	headers: Record<string, string>,
	tries = 1,
): Promise<Uint8Array> => {
	const attempts = 5;

	try {
		const upstream = await readTarget({
			accountId: "",
			expiresAt: 0,
			headers,
			kind: "segment",
			mirrors: mirrorsFor(url, playlistUrl),
			url,
		});

		return unwrapDisguised(upstream.bytes);
	} catch (error) {
		if (tries === attempts) {
			throw error;
		}

		await Bun.sleep(tries * 1.5 * second);

		return await readWithRetries(url, playlistUrl, headers, tries + 1);
	}
};
