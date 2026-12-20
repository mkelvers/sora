import { db, migrate } from "./client";

await migrate();

await db.$client.close();
