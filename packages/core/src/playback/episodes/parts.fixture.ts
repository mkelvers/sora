import type { ContentLanguage } from "../../models/series";
import type { ProviderUnit } from "./episodes";
import type { LaterPart } from "./parts";

export const list = (
	series: string,
	count: number,
	{
		first = 1,
		languages = ["sub"],
		video = 1,
	}: {
		first?: number;
		languages?: ContentLanguage[] | null;
		video?: number;
	} = {},
): ProviderUnit[] =>
	Array.from(
		{
			length: count,
		},
		(_, index) => ({
			addedAt: null,
			id: `anikoto:${series}-${video + index}`,
			isFiller: false,
			languages,
			number: first + index,
			title: `Episode ${first + index}`,
		}),
	);

export const following = (units: ProviderUnit[], values: Partial<LaterPart> = {}): LaterPart => ({
	anilistId: 2,
	episodes: units.length,
	isNext: true,
	offset: null,
	seriesId: "next",
	units,
	...values,
});
