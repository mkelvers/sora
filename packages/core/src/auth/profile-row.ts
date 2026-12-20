import type { profile } from "../database/schema/auth";
import type { Profile } from "../models/account";

export class ProfileRow {
	readonly #row: typeof profile.$inferSelect;

	constructor(row: typeof profile.$inferSelect) {
		this.#row = row;
	}

	get profile(): Profile {
		const row = this.#row;

		return {
			avatar: {
				seed: row.avatarSeed,
				style: row.avatarStyle,
			},
			color: row.color,
			created_at: row.createdAt.toISOString(),
			id: row.id,
			name: row.name,
		};
	}
}
