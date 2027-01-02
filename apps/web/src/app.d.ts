import type { Profile, SoraClient } from "@sora/sdk";

declare global {
	interface HTMLVideoElement {
		webkitEnterFullscreen?: () => void;
		readonly webkitSupportsFullscreen?: boolean;
	}

	namespace App {
		interface PageState {
			playbackResume?: {
				position: number;
				profileId: string;
			};
		}

		interface Locals {
			viewer: {
				sora: SoraClient;
				profiles: Profile[];
				profile: Profile | null;
			} | null;
		}
	}
}
