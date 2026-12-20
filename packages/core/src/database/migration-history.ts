import { readFileSync } from "node:fs";
import path from "node:path";

import { readMigrationFiles } from "drizzle-orm/migrator";
import { z } from "zod";

/** A migration in `packages/core/drizzle`, hashed the way drizzle records it. */
export interface MigrationFile {
	hash: string;
	tag: string;
	when: number;
}

/** A migration as `drizzle.__drizzle_migrations` records it once applied. */
export interface RecordedMigration {
	createdAt: number;
	hash: string;
}

export const readMigrationHistory = (folder: string): MigrationFile[] => {
	const journal = z
		.object({
			entries: z.array(
				z.object({
					tag: z.string(),
					when: z.number(),
				}),
			),
		})
		.parse(JSON.parse(readFileSync(path.join(folder, "meta/_journal.json"), "utf-8")));

	const tags = new Map(journal.entries.map(({ tag, when }) => [when, tag]));

	return readMigrationFiles({
		migrationsFolder: folder,
	}).map(({ folderMillis, hash }) => ({
		hash,
		tag: tags.get(folderMillis) ?? String(folderMillis),
		when: folderMillis,
	}));
};

export const skippedMigrations = (
	files: MigrationFile[],
	recorded: RecordedMigration[],
): string[] => {
	const hashes = new Map(recorded.map(({ createdAt, hash }) => [createdAt, hash]));
	const newest = Math.max(...recorded.map(({ createdAt }) => createdAt));

	return files.flatMap(({ hash, tag, when }) => {
		const applied = hashes.get(when);

		if (applied === undefined) {
			// Drizzle only applies files newer than the last one recorded.
			if (when < newest) {
				return [`${tag} was never applied, and a newer migration was, so drizzle never will`];
			}

			return [];
		}

		if (applied === hash) {
			return [];
		}

		// Drizzle never compares hashes.
		return [`${tag} was applied as a different version of its file`];
	});
};
