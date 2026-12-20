import { db } from "../src/database/client";
import { profile, user } from "../src/database/schema/auth";

export const addProfiles = async (...ids: readonly string[]) => {
	await db.insert(user).values(
		ids.map((id) => ({
			displayUsername: id,
			email: `${id}@sora.invalid`,
			id,
			name: id,
			username: id,
		})),
	);
	await db.insert(profile).values(
		ids.map((id) => ({
			avatarSeed: id,
			avatarStyle: "sprouts" as const,
			color: "#4f7cff",
			id,
			name: "Test",
			userId: id,
		})),
	);
};
