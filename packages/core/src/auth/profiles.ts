import { defined } from "@sora/shared";
import { and, asc, count, eq } from "drizzle-orm";

import { db } from "../database/client";
import type { avatarStyle } from "../database/schema/auth";
import { profile } from "../database/schema/auth";
import {
	episodeProgress,
	featuredPick,
	list,
	notificationDismissal,
	notificationRead,
	playbackPreference,
	profilePreference,
	seriesState,
} from "../database/schema/library";
import { InvalidInputError, LastProfileError, UnknownProfileError } from "../errors";
import { ids } from "../ids";
import { ProfileInputSchema } from "../models/account";
import type { Profile, ProfileInput } from "../models/account";
import { ProfileRow } from "./profile-row";

export type AvatarStyle = (typeof avatarStyle.enumValues)[number];

/** Tile colors, handed out in turn to new profiles. */
const palette = [
	"#4f7cff",
	"#e5484d",
	"#30a46c",
	"#f5a524",
	"#8e4ec6",
	"#12a594",
	"#e54666",
	"#3e63dd",
];

export const profiles = {
	async create(userId: string, input: ProfileInput): Promise<Profile> {
		const parsed = ProfileInputSchema.safeParse(input);

		if (!parsed.success) {
			throw new InvalidInputError("Invalid profile", {
				cause: parsed.error,
			});
		}

		const { name, color, avatar } = parsed.data;
		const id = ids.create();

		const [existing] = await db
			.select({
				total: count(),
			})
			.from(profile)
			.where(eq(profile.userId, userId));

		const [row] = await db
			.insert(profile)
			.values({
				avatarSeed: avatar?.seed ?? id,
				avatarStyle: avatar?.style ?? "sprouts",
				color: color ?? defined(palette[(existing?.total ?? 0) % palette.length]),
				id,
				name,
				userId,
			})
			.returning();

		return new ProfileRow(defined(row)).profile;
	},

	async get(userId: string, id: string): Promise<Profile> {
		const [row] = await db
			.select()
			.from(profile)
			.where(and(eq(profile.id, id), eq(profile.userId, userId)))
			.limit(1);

		if (!row) {
			throw new UnknownProfileError(id);
		}

		return new ProfileRow(row).profile;
	},

	async list(userId: string): Promise<Profile[]> {
		const rows = await db
			.select()
			.from(profile)
			.where(eq(profile.userId, userId))
			.orderBy(asc(profile.createdAt), asc(profile.id));

		return rows.map((row) => new ProfileRow(row).profile);
	},

	async remove(userId: string, id: string) {
		await profiles.get(userId, id);
		await db.transaction(async (tx) => {
			// Locks the account's profiles, so two deletions at once cannot remove the last two.
			const owned = await tx
				.select({
					id: profile.id,
				})
				.from(profile)
				.where(eq(profile.userId, userId))
				.for("update");

			if (owned.length <= 1) {
				throw new LastProfileError(id);
			}

			await tx.delete(episodeProgress).where(eq(episodeProgress.userId, id));
			await tx.delete(seriesState).where(eq(seriesState.userId, id));
			await tx.delete(list).where(eq(list.userId, id));
			await tx.delete(notificationRead).where(eq(notificationRead.userId, id));
			await tx.delete(notificationDismissal).where(eq(notificationDismissal.userId, id));
			await tx.delete(playbackPreference).where(eq(playbackPreference.userId, id));
			await tx.delete(profilePreference).where(eq(profilePreference.userId, id));
			await tx.delete(featuredPick).where(eq(featuredPick.userId, id));
			await tx.delete(profile).where(eq(profile.id, id));
		});
	},

	async update(userId: string, id: string, input: Partial<ProfileInput>): Promise<Profile> {
		const parsed = ProfileInputSchema.partial().safeParse(input);

		if (!parsed.success) {
			throw new InvalidInputError("Invalid profile", {
				cause: parsed.error,
			});
		}

		const { avatar, ...changes } = parsed.data;

		const [row] = await db
			.update(profile)
			.set({
				...changes,
				...(avatar && {
					avatarSeed: avatar.seed,
					avatarStyle: avatar.style,
				}),
			})
			.where(and(eq(profile.id, id), eq(profile.userId, userId)))
			.returning();

		if (!row) {
			throw new UnknownProfileError(id);
		}

		return new ProfileRow(row).profile;
	},
};
