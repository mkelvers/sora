import type { Notification } from "../../models/library";
import { placeholderTitle } from "../../series/episode-details";

export const startsWhen = (startDate: string | null): string | null => {
	const [year, month, dayOfMonth] = (startDate ?? "").split("-").map(Number);

	if (!year) {
		return null;
	}

	if (!month) {
		return `in ${year}`;
	}

	const date = new Date(Date.UTC(year, month - 1, dayOfMonth || 1));

	const format = new Intl.DateTimeFormat("en-US", {
		...(dayOfMonth && {
			day: "numeric",
		}),
		month: "long",
		timeZone: "UTC",
		year: "numeric",
	});

	let preposition = "in";

	if (dayOfMonth) {
		preposition = "on";
	}

	return `${preposition} ${format.format(date)}`;
};

export class Message {
	readonly #group: Pick<Notification, "kind" | "first_episode" | "last_episode" | "episode_title">;
	readonly #movie: boolean;
	readonly #startDate: string | null;

	constructor(
		group: Pick<Notification, "kind" | "first_episode" | "last_episode" | "episode_title">,
		title: {
			movie: boolean;
			startDate: string | null;
		},
	) {
		this.#group = group;
		this.#movie = title.movie;
		this.#startDate = title.startDate;
	}

	get text(): string {
		const group = this.#group;
		const movie = this.#movie;

		if (group.kind === "announced") {
			return this.#announcement;
		}

		const first = group.first_episode ?? 1;
		const last = group.last_episode ?? first;
		let released = `Episode ${last} is`;

		if (group.episode_title && !placeholderTitle.test(group.episode_title)) {
			released = `Episode ${last}, "${group.episode_title}", is`;
		}

		if (last - first === 1) {
			released = `Episodes ${first} and ${last} are`;
		} else if (last > first) {
			released = `Episodes ${first} to ${last} are`;
		}

		if (movie) {
			released = "The film is";
		}

		if (group.kind === "dub") {
			return `${released} now dubbed in English.`;
		}

		if (group.kind === "premiere" && !movie) {
			return `The season has started. ${released} out.`;
		}

		return `${released} out.`;
	}

	get #announcement(): string {
		let announced = "A new season";

		if (this.#movie) {
			announced = "A new film";
		}

		const starts = startsWhen(this.#startDate);

		if (starts) {
			return `${announced} is coming ${starts}.`;
		}

		return `${announced} has been announced.`;
	}
}
