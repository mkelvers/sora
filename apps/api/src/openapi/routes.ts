/** `operationId`s name the methods of generated clients, so never rename one within `/v1`. */
import { contract as devices } from "../resources/devices/contract";
import { contract as notifications } from "../resources/notifications/contract";
import { contract as nowWatching } from "../resources/now-watching/contract";
import { contract as playback } from "../resources/playback/contract";
import { contract as profiles } from "../resources/profiles/contract";
import { contract as progress } from "../resources/progress/contract";
import { contract as series } from "../resources/series/contract";
import { contract as transfer } from "../resources/transfer/contract";
import { contract as watchlist } from "../resources/watchlist/contract";

/** Importing this starts no server and touches no database. */
export const route = {
	...series,
	...playback,
	...devices,
	...profiles,
	...transfer,
	...progress,
	...watchlist,
	...notifications,
	...nowWatching,
};
