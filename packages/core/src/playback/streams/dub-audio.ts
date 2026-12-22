import { attempt, second, sequence } from "@sora/shared";

import type { ProviderUnit } from "../episodes/episodes";
import type { ProviderVideo, StreamProvider } from "../providers/provider";
import { servedLocale } from "../providers/registry";
import { audioLanguages, isInLocale } from "../proxy/playlist";
import { canFetchStream, readPlaylist } from "../proxy/proxy";
import type { PlaylistReader } from "../proxy/proxy";
import { StreamUpstreamError } from "../proxy/upstream-error";

/**
 * What {@link probeVideos} found of one video; `null` when no host serves it.
 * `audioLanguages` is `null` when the host answered 429: it is up and
 * throttling a burst, which requests for the stream wait out, but its playlist
 * was not read.
 */
export type VideoProbe = {
	/** See {@link audioLanguages}; empty for a video that is not HLS. */
	audioLanguages: string[] | null;
} | null;

/** How {@link probeVideos} reaches hosts; tests pass their own. */
export interface ProbeDependencies {
	readPlaylist: PlaylistReader;
	canFetchStream: typeof canFetchStream;
}

export const probeVideos = (
	videos: readonly ProviderVideo[],
	dependencies?: ProbeDependencies,
): Promise<VideoProbe[]> => {
	/** How long a video's host has to answer before its provider is passed over. */
	const timeoutMs = 3 * second;

	const hosts = dependencies ?? {
		canFetchStream,
		readPlaylist,
	};

	return Promise.all(
		videos.map(async (video) => {
			// A host that never answers would otherwise hold up every play.
			const signal = AbortSignal.timeout(timeoutMs);

			if (video.format === "hls") {
				const { data, error } = await attempt(
					hosts.readPlaylist(video.url, video.headers, {
						mirrors: video.mirrors,
						signal,
					}),
					StreamUpstreamError,
				);

				if (!error) {
					return {
						audioLanguages: audioLanguages(data.content),
					};
				}

				if (error.status !== 429) {
					return null;
				}

				return {
					audioLanguages: null,
				};
			}

			const loads = await hosts.canFetchStream(video.url, video.headers, video.mirrors, signal);

			if (loads) {
				return {
					audioLanguages: [],
				};
			}

			return null;
		}),
	);
};

export const hasDubAudio = (probes: readonly VideoProbe[]) =>
	// A video that lists no languages is taken at the provider's word.
	probes.some(
		(probe) =>
			!!probe?.audioLanguages &&
			(probe.audioLanguages.length === 0 ||
				probe.audioLanguages.some((language) => isInLocale(language, servedLocale))),
	);

export const servesDub = async (
	provider: Pick<StreamProvider, "resolveStream">,
	episodeId: string,
) => {
	const { data, error } = await attempt(provider.resolveStream(episodeId, "dub"));

	return !error && hasDubAudio(await probeVideos(data.videos));
};

export const withConfirmedDubs = async (
	units: readonly ProviderUnit[],
	previous: readonly ProviderUnit[] | null,
	confirm: (unit: ProviderUnit) => Promise<boolean>,
): Promise<ProviderUnit[]> => {
	// Checking every dub would cost a stream lookup per episode.
	if (!previous) {
		return [...units];
	}

	const dubbedBefore = new Set(
		previous.filter((unit) => unit.languages?.includes("dub")).map((unit) => unit.number),
	);

	// Providers list a dub before its audio is out.
	const unconfirmed = new Set<string>();
	await sequence.all(
		units.filter((unit) => unit.languages?.includes("dub") && !dubbedBefore.has(unit.number)),
		async (unit) => {
			if (!(await confirm(unit))) {
				unconfirmed.add(unit.id);
			}
		},
	);

	return units.map((unit) => {
		if (unconfirmed.has(unit.id)) {
			return {
				...unit,
				languages: unit.languages?.filter((language) => language !== "dub") ?? null,
			};
		}

		return unit;
	});
};
