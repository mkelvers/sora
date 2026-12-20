import { expect, test } from "bun:test";

import { summarizeTaste } from "./taste-summary";

test("counts each title once per genre, the genre with the most titles first", () => {
	expect(
		summarizeTaste([
			{
				genres: ["Fantasy", "Fantasy"],
				my_rating_out_of_5: 5,
				status: "dropped",
			},
			{
				genres: ["Fantasy", "Drama"],
				my_rating_out_of_5: 4,
				status: "completed",
			},
			{
				genres: ["Fantasy"],
				my_rating_out_of_5: 4,
				status: "completed",
			},
			{
				genres: ["Fantasy", "Action"],
				my_rating_out_of_5: null,
				status: null,
			},
		]),
	).toEqual([
		{
			completed: 2,
			dropped: 1,
			genre: "Fantasy",
			my_average_rating_out_of_5: 4.3,
			titles: 4,
		},
		{
			completed: 0,
			dropped: 0,
			genre: "Action",
			my_average_rating_out_of_5: null,
			titles: 1,
		},
		{
			completed: 1,
			dropped: 0,
			genre: "Drama",
			my_average_rating_out_of_5: 4,
			titles: 1,
		},
	]);
});
