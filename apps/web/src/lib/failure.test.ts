import { expect, test } from "bun:test";

import { Failure, unanswered } from "./failure";

test.each([502, 503, 504, 520, 530])("counts %d as no answer from Sora", (status) => {
	expect(unanswered(status)).toBe(true);
	expect(new Failure("That couldn't be saved.", status).cause).toBe("unreachable");
});

test.each([401, 404, 500, 501, 505])("counts %d as an answer from Sora", (status) => {
	expect(unanswered(status)).toBe(false);
	expect(new Failure("That couldn't be saved.", status).cause).not.toBe("unreachable");
});
