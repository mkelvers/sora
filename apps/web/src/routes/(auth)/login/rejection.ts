export const wrongCredentials = new Set([
	"INVALID_USERNAME_OR_PASSWORD",
	// No account can have these, so the API refuses them before it looks for one.
	"INVALID_USERNAME",
	"USERNAME_TOO_SHORT",
	"USERNAME_TOO_LONG",
	"PASSWORD_TOO_LONG",
]);
