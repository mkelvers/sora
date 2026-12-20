import { sequence } from "@sora/shared";
import { and, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "../../database/client";
import {
	importConnection,
	importRecord,
	list,
	listTitle,
	seriesState,
} from "../../database/schema/library";
import { InvalidInputError } from "../../errors";
import { ImportConnectionSchema, LibraryImportSchema } from "../../models/transfer";
import type {
	ImportConnection,
	ImportUndo,
	LibraryImport,
	LibraryImportReport,
} from "../../models/transfer";
import { Batches } from "./batches";
import { Importer } from "./importer";
import { readAnilistAccount, readMalAccount } from "./oauth";
import { parseMalExport, readAnilist } from "./sources";

export const importLibrary = async (
	userId: string,
	request: LibraryImport,
	now = new Date(),
): Promise<LibraryImportReport> => {
	const parsed = LibraryImportSchema.safeParse(request);

	if (!parsed.success) {
		throw new InvalidInputError("Invalid import", {
			cause: parsed.error,
		});
	}

	const { data } = parsed;

	const importer = new Importer(userId, now);

	if (data.source === "sora") {
		const { additions, lists } = Importer.file(data.document);

		return await importer.add(additions, lists);
	}

	if (data.source === "anilist") {
		return await importer.add(importer.from(await readAnilist(data.username)));
	}

	if (data.source === "anilist_account") {
		const { account, entries } = await readAnilistAccount(data.authorization);
		await importer.remember(data.source, account);

		return await importer.add(importer.from(entries));
	}

	if (data.source === "myanimelist_account") {
		const { account, entries } = await readMalAccount(data.authorization);
		await importer.remember(data.source, account);

		return await importer.addMal(entries);
	}

	return await importer.addMal(parseMalExport(data.xml));
};

export const listImportConnections = async (userId: string): Promise<ImportConnection[]> => {
	const rows = await db.select().from(importConnection).where(eq(importConnection.userId, userId));

	return rows.map((row) =>
		ImportConnectionSchema.parse({
			account_name: row.accountName,
			connected_at: row.connectedAt.toISOString(),
			source: row.source,
		}),
	);
};

export const disconnectImport = async (userId: string, source: ImportConnection["source"]) => {
	await db
		.delete(importConnection)
		.where(and(eq(importConnection.userId, userId), eq(importConnection.source, source)));
};

export const undoImport = async (userId: string, importId: string): Promise<ImportUndo> => {
	const undone: ImportUndo = {
		episodes_removed: 0,
		list_titles_removed: 0,
		lists_removed: 0,
		ratings_removed: 0,
		watchlist_removed: 0,
	};

	await db.transaction(async (tx) => {
		const [record] = await tx
			.select()
			.from(importRecord)
			.where(and(eq(importRecord.userId, userId), eq(importRecord.id, importId)))
			.limit(1);

		if (!record) {
			return;
		}

		const ratings = z
			.array(
				z.object({
					rated_at: z.iso.datetime(),
					rating: z.number().int().min(1).max(5),
					series_id: z.string(),
				}),
			)
			.parse(record.ratings);

		await sequence.all(new Batches(ratings).all, async (batch) => {
			const rows = JSON.stringify(batch);

			const removed = await tx.execute(sql`
				delete from series_rating as rating
				using jsonb_to_recordset(${rows}::text::jsonb) as added(series_id text, rating int, rated_at timestamptz)
				where rating.user_id = ${userId}
					and rating.series_id = added.series_id
					and rating.rating = added.rating
					and rating.rated_at = added.rated_at
				returning 1
			`);

			undone.ratings_removed += removed.length;
		});

		const lists = z
			.object({
				created: z.array(z.string()),
				titles: z.array(z.tuple([z.string(), z.string()])),
			})
			.parse(record.lists);

		await sequence.all(new Batches(lists.titles).all, async (batch) => {
			const rows = JSON.stringify(
				batch.map(([listId, seriesId]) => ({
					l: listId,
					s: seriesId,
				})),
			);

			const removed = await tx.execute(sql`
				delete from list_title
				using list, jsonb_to_recordset(${rows}::text::jsonb) as added(l text, s text)
				where list.id = list_title.list_id
					and list.user_id = ${userId}
					and list_title.list_id = added.l
					and list_title.series_id = added.s
				returning 1
			`);

			undone.list_titles_removed += removed.length;
		});

		await sequence.all(new Batches(lists.created).all, async (batch) => {
			const removed = await tx
				.delete(list)
				.where(
					and(
						eq(list.userId, userId),
						inArray(list.id, batch),
						notExists(tx.select().from(listTitle).where(eq(listTitle.listId, list.id))),
					),
				)
				.returning({
					id: list.id,
				});

			undone.lists_removed += removed.length;
		});

		const seriesIds = z.array(z.string()).parse(record.seriesIds);
		const rewatches = z.array(z.string()).parse(record.rewatches);
		const episodes = z.array(z.tuple([z.string(), z.number(), z.boolean()])).parse(record.episodes);
		await sequence.all(new Batches(episodes).all, async (batch) => {
			const rows = JSON.stringify(
				batch.map(([seriesId, episode, rewatch]) => ({
					e: episode,
					r: rewatch,
					s: seriesId,
				})),
			);

			const removed = await tx.execute(sql`
				delete from episode_progress as progress
				using jsonb_to_recordset(${rows}::text::jsonb) as added(s text, e int, r boolean)
				where progress.user_id = ${userId}
					and progress.series_id = added.s
					and progress.episode = added.e
					and progress.rewatch = added.r
				returning 1
			`);

			undone.episodes_removed += removed.length;
		});

		await sequence.all(new Batches(seriesIds).all, async (batch) => {
			const cleared = await tx
				.update(seriesState)
				.set({
					addedAt: null,
					status: null,
					statusChangedAt: null,
				})
				.where(and(eq(seriesState.userId, userId), inArray(seriesState.seriesId, batch)))
				.returning({
					seriesId: seriesState.seriesId,
				});

			undone.watchlist_removed += cleared.length;
		});

		await sequence.all(new Batches(rewatches).all, async (batch) => {
			await tx
				.update(seriesState)
				.set({
					rewatchStartedAt: null,
				})
				.where(and(eq(seriesState.userId, userId), inArray(seriesState.seriesId, batch)));
		});

		await sequence.all(new Batches([...seriesIds, ...rewatches]).all, async (batch) => {
			await tx
				.delete(seriesState)
				.where(
					and(
						eq(seriesState.userId, userId),
						inArray(seriesState.seriesId, batch),
						isNull(seriesState.status),
						isNull(seriesState.rewatchStartedAt),
						isNull(seriesState.dismissedAt),
					),
				);
		});

		await tx.delete(importRecord).where(eq(importRecord.userId, userId));
	});

	return undone;
};
