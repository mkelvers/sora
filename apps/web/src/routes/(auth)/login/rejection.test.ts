import { expect, test } from "bun:test";

import { wrongCredentials } from "./rejection";

test.each([
	"INVALID_USERNAME_OR_PASSWORD",
	"INVALID_USERNAME",
	"USERNAME_TOO_SHORT",
	"USERNAME_TOO_LONG",
	"PASSWORD_TOO_LONG",
])("counts %s as a wrong username or password", (code) => {
	expect(wrongCredentials.has(code)).toBe(true);
});

test.each([
	"HTTP_ERROR",
	"INTERNAL_ERROR",
	"FAILED_TO_CREATE_SESSION",
	"TOO_MANY_REQUESTS",
	"VALIDATION_ERROR",
	"FORBIDDEN",
])("does not blame the credentials for %s", (code) => {
	expect(wrongCredentials.has(code)).toBe(false);
});
