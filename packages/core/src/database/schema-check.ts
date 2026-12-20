import { parseSQLFile, queryASTToIR } from "@pgtyped/parser";
import { processSQLQueryIR } from "@pgtyped/runtime";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

/** A column, named `schema.table.column`, as the database or the code has it. */
export interface ColumnName {
	column: string;
	schema: string;
	table: string;
}

export const definedColumns = <TModule extends Record<string, unknown>>(
	modules: TModule[],
): ColumnName[] =>
	modules.flatMap((module) =>
		Object.values(module).flatMap((value) => {
			if (!is(value, PgTable)) {
				return [];
			}

			const { columns, name, schema = "public" } = getTableConfig(value);

			return columns.map((column) => ({
				column: column.name,
				schema,
				table: name,
			}));
		}),
	);

export const missingSchema = (defined: ColumnName[], live: ColumnName[]): string[] => {
	const liveTables = new Set(live.map(({ schema, table }) => `${schema}.${table}`));

	const liveColumns = new Set(
		live.map(({ column, schema, table }) => `${schema}.${table}.${column}`),
	);

	const missing = new Set<string>();

	// Branches share the dev database, so a dropped branch's migration can remove what this
	// one queries.
	for (const { column, schema, table } of defined) {
		const tableName = `${schema}.${table}`;

		if (!liveTables.has(tableName)) {
			missing.add(`table ${tableName}`);
		} else if (!liveColumns.has(`${tableName}.${column}`)) {
			missing.add(`column ${tableName}.${column}`);
		}
	}

	return [...missing];
};

/** One query of a `.sql` file, as the SQL it sends, with `$1`-style parameters. */
export interface FileQuery {
	/** The file, relative to `src`, such as `series/sql/franchise-relations.sql`. */
	file: string;
	/** Its pgTyped `@name`. */
	name: string;
	text: string;
}

export const fileQueries = async (): Promise<FileQuery[]> => {
	const source = new URL("..", import.meta.url).pathname;
	const files = await Array.fromAsync(new Bun.Glob("**/*.sql").scan(source));

	const queries = await Promise.all(
		files.toSorted().map(async (file) => {
			const { events, queries: parsed } = parseSQLFile(await Bun.file(`${source}${file}`).text());
			const failure = events.find((event) => "critical" in event);

			if (failure) {
				throw new Error(`${file} does not parse as pgTyped SQL: ${failure.message.text}`);
			}

			return parsed.map((query) => ({
				file,
				name: query.name,
				text: processSQLQueryIR(queryASTToIR(query)).query,
			}));
		}),
	);

	return queries.flat();
};
