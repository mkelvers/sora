import { defined } from "@sora/shared";

import type { Anime } from "../../catalog/models/anime";
import { sqlConnection } from "../../database/client";
import { aniKoto } from "../providers/registry";
import type { ProviderUnit } from "./episodes";
import { ProviderUnitsSchema } from "./listing";
import { laterParts } from "./sql/later-parts.generated";

export interface LaterPart {
	anilistId: number;
	seriesId: string;
	/** Whether it follows the season directly. */
	isNext: boolean;
	/** How many episodes AniList counts, or `null` when that is unknown. */
	episodes: number | null;
	/**
	 * How many episodes come before its first one in the AniKoto series it shares with the
	 * season, or `null` when it does not continue one.
	 */
	offset: number | null;
	/** The episodes its page lists, in order. */
	units: ProviderUnit[];
}

export interface MovedEpisode {
	/** Its number in the season's list. */
	from: number;
	part: LaterPart;
	/** Its number in the part. */
	to: number;
}

export interface Division {
	own: ProviderUnit[];
	moved: MovedEpisode[];
}

export const divide = (
	units: readonly ProviderUnit[],
	total: number,
	parts: readonly LaterPart[],
): Division => {
	const past = units.filter((unit) => unit.number > total);
	const next = parts.filter((part) => part.isNext);

	const whole = {
		moved: [],
		own: [...units],
	};

	// AniKoto numbers on through both parts, which then list the very same videos.
	const isShared = next.some((part) => part.units[0]?.id === past[0]?.id);

	// AniKoto lists the next part twice, here and in a series of its own. A single episode past
	// the end is as likely a special as the next part, whatever their counts.
	const relisted = next.find((part) => {
		const isSameLength = part.episodes === past.length && part.units.length === past.length;

		return isSameLength && past.length > 1;
	});

	const placed = parts.map((part) => {
		const numbers = new Map(part.units.map(({ id, number }) => [id, number]));
		const shared = past.findLast(({ id }) => numbers.has(id));
		let { offset } = part;

		// A part without a match still has its place, by the latest video both list.
		if (shared) {
			offset ??= shared.number - defined(numbers.get(shared.id));
		}

		return {
			numbers,
			offset,
			part,
		};
	});

	const moved = past.flatMap((unit, index): MovedEpisode[] => {
		const from = unit.number;

		if (!isShared) {
			const twin = relisted?.units[index];

			const offersAll = unit.languages?.every((language) => twin?.languages?.includes(language));
			const isTwin = relisted && twin && offersAll;

			if (isTwin) {
				return [
					{
						from,
						part: relisted,
						to: twin.number,
					},
				];
			}

			return [];
		}

		for (const { numbers, offset, part } of placed) {
			// An episode just out is often in the season's list before it is in the part's.
			const expected = from - (offset ?? Infinity);
			const isExpected = expected >= 1 && expected <= (part.episodes ?? Infinity);
			let to = numbers.get(unit.id);

			if (isExpected) {
				to ??= expected;
			}

			if (to !== undefined) {
				return [
					{
						from,
						part,
						to,
					},
				];
			}
		}

		return [];
	});

	// An episode without a page elsewhere, or a dub only this list has, would be lost.
	if (moved.length < past.length) {
		return whole;
	}

	return {
		moved,
		own: units.filter((unit) => unit.number <= total),
	};
};

export const divideSeason = async (
	anime: Pick<Anime, "episodes" | "id">,
	units: readonly ProviderUnit[],
): Promise<Division> => {
	const { episodes: total, id } = anime;

	if (total === null || units.every((unit) => unit.number <= total)) {
		return {
			moved: [],
			own: [...units],
		};
	}

	const rows = await laterParts.run(
		{
			anilistId: id,
			provider: aniKoto.id,
		},
		sqlConnection,
	);

	const parts = rows.flatMap((row) => {
		const listed = ProviderUnitsSchema.safeParse(row.units);

		if (listed.success) {
			return [
				{
					...row,
					units: listed.data,
				},
			];
		}

		return [];
	});

	return divide(units, total, parts);
};
