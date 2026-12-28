import { attempt } from "@sora/shared";

export interface ProgressAddress {
	readonly episode: number;
	readonly profileId: string;
	readonly seriesId: string;
}

export interface ProgressSnapshot {
	duration_seconds: number;
	finished: boolean;
	position_seconds: number;
}

type Report = ProgressSnapshot & { leaving: boolean };

export class ProgressReports {
	readonly #pending: {
		address: ProgressAddress;
		report: Report;
	}[] = [];
	readonly #save: (input: ProgressAddress & Report) => Promise<void>;
	readonly #settled: (address: ProgressAddress, failed: boolean) => void;
	#failed?: {
		address: ProgressAddress;
		report: Report;
	};
	#over?: {
		address: ProgressAddress;
		position: number;
	};
	#saving = false;

	constructor(
		save: (input: ProgressAddress & Report) => Promise<void>,
		settled: (address: ProgressAddress, failed: boolean) => void,
	) {
		this.#save = save;
		this.#settled = settled;
	}

	enqueue(address: ProgressAddress, { finished, ...rest }: Report) {
		const over = this.#over?.address === address && rest.position_seconds >= this.#over.position;

		const report = {
			...rest,
			finished: finished || over,
		};

		if (report.finished && !over) {
			this.#over = {
				address,
				position: report.position_seconds,
			};
		}

		const pending = this.#pending.at(-1);

		if (pending?.address === address) {
			pending.report = {
				...report,
				finished: report.finished || pending.report.finished,
				leaving: report.leaving || pending.report.leaving,
			};
		} else {
			this.#pending.push({
				address,
				report,
			});
		}

		if (!this.#saving) {
			void this.#drain();
		}
	}

	async #drain() {
		const next = this.#pending.shift();

		if (!next) {
			this.#saving = false;

			return;
		}

		this.#saving = true;
		const { address, report } = next;
		let retry: Report | undefined;

		if (this.#failed?.address === address) {
			retry = this.#failed.report;
		}

		const merged: Report = {
			...report,
			finished: report.finished || (retry?.finished ?? false),
			leaving: report.leaving || (retry?.leaving ?? false),
		};

		const { error } = await attempt(
			this.#save({
				...address,
				...merged,
			}),
		);

		this.#failed = undefined;

		if (error) {
			this.#failed = {
				address,
				report: merged,
			};
		}

		this.#settled(address, error !== null);
		await this.#drain();
	}
}
