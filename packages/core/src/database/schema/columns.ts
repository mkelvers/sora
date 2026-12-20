import { customType, timestamp } from "drizzle-orm/pg-core";

/** A `timestamp with time zone` column; every timestamp in the schema uses one. */
export const timestamptz = (name: string) =>
	timestamp(name, {
		withTimezone: true,
	});

/**
 * Use this instead of drizzle's `jsonb`, which stringifies values that Bun's driver then encodes
 * again.
 */
export const jsonb = customType<{
	data: unknown;
	driverData: unknown;
}>({
	dataType: () => "jsonb",
	fromDriver: (value) => value,
	toDriver: (value) => value,
});

/** A `bytea` column, read and written as a `Uint8Array`. */
export const bytea = customType<{
	data: Uint8Array;
	driverData: Uint8Array;
}>({
	dataType: () => "bytea",
	fromDriver: (value) => value,
	toDriver: (value) => value,
});
