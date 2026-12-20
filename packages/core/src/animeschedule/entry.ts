import { z } from "zod";

export class Entry {
	/** One release in AnimeSchedule's timetable, as far as it is read. */
	static readonly schema = z.object({
		airType: z.enum(["raw", "sub", "dub"]),
		airingStatus: z.string(),
		/** When the hold starts and ends; `0001-01-01T00:00:00Z` when not known. */
		delayedFrom: z.iso
			.datetime({
				offset: true,
			})
			.optional(),
		/** Set, as `Delayed` or `Break`, while the episode is held back; see {@link Entry.heldBack}. */
		delayedText: z.string().optional(),
		delayedUntil: z.iso
			.datetime({
				offset: true,
			})
			.optional(),
		/** Whether the show is a Chinese animation, which AnimeSchedule files apart from anime. */
		donghua: z.boolean().optional(),
		episodeDate: z.iso.datetime({
			offset: true,
		}),
		episodeNumber: z.number().int().positive(),
		/** The length of an episode in minutes; absent or 0 when not known. */
		lengthMin: z.number().int().nonnegative().nullish(),
		route: z.string().min(1),
		/** How many episodes before `episodeNumber` come out with it, as in a double-episode premiere. */
		subtractedEpisodeNumber: z.number().int().nonnegative().optional(),
	});

	/** A date AnimeSchedule sends for one it does not know. */
	static readonly #unknownDate = "0001-01-01T00:00:00Z";

	readonly #entry: z.infer<typeof Entry.schema>;

	constructor(entry: z.infer<typeof Entry.schema>) {
		this.#entry = entry;
	}

	get heldBack(): boolean {
		const entry = this.#entry;

		if (entry.airingStatus === "delayed-air") {
			return true;
		}

		// The weeks of a longer delay are only marked by this text.
		if (!entry.delayedText) {
			return false;
		}

		const airsAt = Date.parse(entry.episodeDate);
		const from = this.#known("delayedFrom");
		const until = this.#known("delayedUntil");

		return (from === null || airsAt >= from) && (until === null || airsAt < until);
	}

	#known(bound: "delayedFrom" | "delayedUntil"): number | null {
		const date = this.#entry[bound];

		if (!date || date === Entry.#unknownDate) {
			return null;
		}

		return Date.parse(date);
	}
}
