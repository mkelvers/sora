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
