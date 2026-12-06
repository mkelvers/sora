// Unit tests run with `--no-env-file` and this preload, so they see these fake
// values and never a developer's real secrets or database. The database URL
// points at a closed port: a unit test that reaches for the database fails
// at once instead of writing somewhere.
Object.assign(process.env, {
	ANIME_SCHEDULE_API_KEY: "test-anime-schedule-key",
	AUTH_SECRET: "test-auth-secret-00000000000000000000",
	DATABASE_URL: "postgresql://127.0.0.1:1/sora_unit_tests",
	STREAM_SIGNING_SECRET: "test-stream-signing-secret-000000000",
	TMDB_READ_ACCESS_TOKEN: "test-tmdb-token",
	WEB_CLIENT_KEY: "test-web-client-key-0000000000000000",
});
