export const localPath = (address: string | null, origin: string) => {
	const target = URL.parse(address ?? "", origin);

	if (!address || target?.origin !== origin) {
		return null;
	}

	const path = target.pathname + target.search;

	if (path.startsWith("//")) {
		return null;
	}

	return path;
};

export const afterEditing = ({ origin, searchParams }: URL) => {
	const opener = localPath(searchParams.get("return"), origin);

	if (opener) {
		return opener;
	}

	const target = searchParams.get("redirect");

	if (target) {
		return `/profiles?redirect=${encodeURIComponent(target)}`;
	}

	return "/profiles";
};
