import { and, asc, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";

import { db } from "../../database/client";
import { list, listTitle, seriesState } from "../../database/schema/library";
import { DuplicateListError, UnknownListError } from "../../errors";
import { ids } from "../../ids";
import type { List, ListInput } from "../../models/library";
import { titles } from "../../series/queries";

class Owned {
	readonly #id: string;
	readonly #userId: string;

	constructor(userId: string, id: string) {
		this.#id = id;
		this.#userId = userId;
	}

	static async load(userId: string, id: string) {
		const [row] = await db
			.select({
				id: list.id,
			})
			.from(list)
			.where(and(eq(list.id, id), eq(list.userId, userId)))
			.limit(1);

		if (!row) {
			throw new UnknownListError(id);
		}

		return new Owned(userId, id);
	}

	async add(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], seriesId: string) {
		await tx
			.insert(seriesState)
			.values({
				addedAt: sql`now()`,
				seriesId,
				status: "plan_to_watch",
				statusChangedAt: sql`now()`,
				userId: this.#userId,
			})
			.onConflictDoUpdate({
				set: {
					addedAt: sql`now()`,
					status: "plan_to_watch",
					statusChangedAt: sql`now()`,
				},
				setWhere: isNull(seriesState.status),
				target: [seriesState.userId, seriesState.seriesId],
			});
		await tx
			.insert(listTitle)
			.values({
				listId: this.#id,
				seriesId,
			})
			.onConflictDoNothing();
	}
}

export const lists = {
	async addTitle(userId: string, id: string, seriesId: string) {
		const owned = await Owned.load(userId, id);
		await titles.assertExists(seriesId);
		await db.transaction(async (tx) => {
			await owned.add(tx, seriesId);
		});
	},

	async create(userId: string, { name, series_id }: ListInput): Promise<List> {
		if (series_id !== undefined) {
			await titles.assertExists(series_id);
		}

		return await db.transaction(async (tx) => {
			const [created] = await tx
				.insert(list)
				.values({
					id: ids.create(),
					name,
					userId,
				})
				.onConflictDoNothing()
				.returning();

			if (!created) {
				throw new DuplicateListError(name);
			}

			const empty = {
				id: created.id,
				name,
				series_ids: [],
			};

			if (series_id === undefined) {
				return empty;
			}

			await new Owned(userId, created.id).add(tx, series_id);

			return {
				...empty,
				series_ids: [series_id],
			};
		});
	},

	async list(userId: string): Promise<List[]> {
		const [owned, listed] = await Promise.all([
			db
				.select({
					id: list.id,
					name: list.name,
				})
				.from(list)
				.where(eq(list.userId, userId))
				.orderBy(asc(list.createdAt), asc(list.id)),
			db
				.select({
					listId: listTitle.listId,
					seriesId: listTitle.seriesId,
				})
				.from(listTitle)
				.innerJoin(list, eq(list.id, listTitle.listId))
				.innerJoin(
					seriesState,
					and(eq(seriesState.userId, list.userId), eq(seriesState.seriesId, listTitle.seriesId)),
				)
				.where(and(eq(list.userId, userId), isNotNull(seriesState.status)))
				.orderBy(desc(listTitle.addedAt), asc(listTitle.seriesId)),
		]);

		const members = Map.groupBy(listed, ({ listId }) => listId);

		return owned.map(({ id, name }) => ({
			id,
			name,
			series_ids: (members.get(id) ?? []).map(({ seriesId }) => seriesId),
		}));
	},

	async remove(userId: string, id: string) {
		const removed = await db
			.delete(list)
			.where(and(eq(list.id, id), eq(list.userId, userId)))
			.returning({
				id: list.id,
			});

		if (removed.length === 0) {
			throw new UnknownListError(id);
		}
	},

	async removeTitle(userId: string, id: string, seriesId: string) {
		await Owned.load(userId, id);
		await db
			.delete(listTitle)
			.where(and(eq(listTitle.listId, id), eq(listTitle.seriesId, seriesId)));
	},

	async rename(userId: string, id: string, name: string) {
		await Owned.load(userId, id);

		const [taken] = await db
			.select({
				id: list.id,
			})
			.from(list)
			.where(
				and(eq(list.userId, userId), ne(list.id, id), sql`lower(${list.name}) = lower(${name})`),
			)
			.limit(1);

		if (taken) {
			throw new DuplicateListError(name);
		}

		await db
			.update(list)
			.set({
				name,
			})
			.where(eq(list.id, id));
	},
};
