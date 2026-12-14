import { z } from "zod";

/**
 * Validated process configuration for the core.
 *
 * Parsed once when first imported. A missing or malformed variable throws at
 * startup instead of failing later inside a request.
 */
export const config = z
	.object({
		/**
		 * An AniList API client, registered at https://anilist.co/settings/developer
		 * with the redirect URL `https://<your web address>/settings/library`. With
		 * both, people can connect their AniList account to import their list.
		 */
		ANILIST_CLIENT_ID: z.string().min(1).optional(),
		ANILIST_CLIENT_SECRET: z.string().min(1).optional(),
		/** AnimeSchedule application token, used to learn when dubs come out. */
		ANIME_SCHEDULE_API_KEY: z.string().min(1),
		/** Secret for signing session tokens. Changing it signs every device out. */
		AUTH_SECRET: z.string().min(32),
		/** PostgreSQL connection string used by the database module. */
		DATABASE_URL: z.url(),
		/**
		 * A MyAnimeList API client, registered at https://myanimelist.net/apiconfig
		 * with the same redirect URL. The secret is only needed when the client
		 * has one. With the ID, people can connect their MyAnimeList account.
		 */
		MAL_CLIENT_ID: z.string().min(1).optional(),
		MAL_CLIENT_SECRET: z.string().min(1).optional(),
		/**
		 * Whether the scheduler stores titles before anyone opens them: the
		 * popular ones, this season's and the next's, and every airing one. Off,
		 * a title is stored when someone opens or searches for it, which takes
		 * seconds, and only franchises already stored and the week's release
		 * timetable grow on their own. On by default.
		 */
		PRELOAD_TITLES: z.stringbool().default(true),
		/**
		 * The `realesrgan-ncnn-vulkan` executable, next to its `models` folder,
		 * which upscales backdrops. Without it, upscaling a backdrop fails; the
		 * scheduler image sets it, so set it empty to turn upscaling off on a
		 * machine whose graphics card it cannot use. With it, upscaling starts
		 * once a graphics card upscales correctly, tested hourly until one does.
		 */
		REALESRGAN_BINARY: z.string().optional(),
		/**
		 * Where the image model that finds text on episode stills is kept. Left
		 * out, it is fetched into the dependency's own folder on first use, and
		 * again whenever that folder is replaced, as by a new container.
		 */
		STILL_MODEL_DIR: z.string().min(1).optional(),
		/**
		 * Secret for signing stream proxy tokens. Tokens authorize the proxy to fetch
		 * one upstream URL, so a leaked secret lets anyone use the proxy.
		 */
		STREAM_SIGNING_SECRET: z.string().min(32),
		/** TMDB API read access token (v4 bearer token), used to group anime into series. */
		TMDB_READ_ACCESS_TOKEN: z.string().min(1),
		/**
		 * Key the web app sends with every playback and stream request, so media
		 * is only served to it and not to anyone calling the API directly, even
		 * with an account. Share it with the web app as `WEB_CLIENT_KEY`.
		 */
		WEB_CLIENT_KEY: z.string().min(32),
		/**
		 * The whisper.cpp `whisper-cli` executable, built with a graphics card
		 * backend, next to the `ggml-small.en.bin` model, which hears what each
		 * dub says so the sub's subtitles can be moved to when its actors say
		 * them. Without it, dubs are not listened to; the scheduler image sets it,
		 * so set it empty to turn listening off on a machine whose graphics card
		 * whisper.cpp cannot use. With it, listening starts once whisper.cpp runs
		 * on a graphics card, tested hourly until it does.
		 */
		WHISPER_BINARY: z.string().optional(),
	})
	.transform((environment) => {
		let anilistClient: {
			clientId: string;
			clientSecret: string;
		} | null = null;

		if (environment.ANILIST_CLIENT_ID && environment.ANILIST_CLIENT_SECRET) {
			anilistClient = {
				clientId: environment.ANILIST_CLIENT_ID,
				clientSecret: environment.ANILIST_CLIENT_SECRET,
			};
		}

		let malClient: {
			clientId: string;
			clientSecret: string | null;
		} | null = null;

		if (environment.MAL_CLIENT_ID) {
			malClient = {
				clientId: environment.MAL_CLIENT_ID,
				clientSecret: environment.MAL_CLIENT_SECRET ?? null,
			};
		}

		return {
			aniListOAuth: anilistClient,
			animeScheduleApiKey: environment.ANIME_SCHEDULE_API_KEY,
			authSecret: environment.AUTH_SECRET,
			databaseUrl: environment.DATABASE_URL,
			myAnimeListOAuth: malClient,
			preloadTitles: environment.PRELOAD_TITLES,
			realesrganBinary: environment.REALESRGAN_BINARY || null,
			stillModelDir: environment.STILL_MODEL_DIR ?? null,
			streamSigningSecret: environment.STREAM_SIGNING_SECRET,
			tmdbReadAccessToken: environment.TMDB_READ_ACCESS_TOKEN,
			webClientKey: environment.WEB_CLIENT_KEY,
			whisperBinary: environment.WHISPER_BINARY || null,
		};
	})
	.parse(process.env);
