import labelEmbeddings from "./still-labels.generated.json";

export const stillModel = "Xenova/clip-vit-base-patch32";

export const sceneLabel = "a frame from an anime episode";

/** What CLIP is asked to tell a scene from; the scene is the first. */
export const stillLabels = [
	sceneLabel,
	"a title card with large text or a logo",
	"a promotional poster with a logo",
	"a black screen with text",
];

export const labelPrompt = (label: string) => `This is a photo of ${label}`;

export const unitLength = (vector: readonly number[]) => {
	const length = Math.hypot(...vector);

	return vector.map((value) => value / length);
};

export const loadStillModel = async (cacheDir: string | null) => {
	/** CLIP's learned temperature, which scales each similarity before the softmax. */
	const logitScale = 100;

	if (
		labelEmbeddings.model !== stillModel ||
		labelEmbeddings.labels.join("\n") !== stillLabels.map(labelPrompt).join("\n")
	) {
		throw new Error(
			"still-labels.generated.json does not match the labels; run bun run stills:embed-labels",
		);
	}

	const { AutoProcessor, CLIPVisionModelWithProjection, env, RawImage } =
		await import("@huggingface/transformers");

	if (cacheDir) {
		env.cacheDir = cacheDir;
	}

	const processor = await AutoProcessor.from_pretrained(stillModel);

	// Only the vision half, at 8 bits: the whole model took up to 900 MB.
	const vision = await CLIPVisionModelWithProjection.from_pretrained(stillModel, {
		dtype: "q8",
	});

	return async (image: Buffer) => {
		const { image_embeds: embeds } = await vision(
			await processor(await RawImage.fromBlob(new Blob([new Uint8Array(image)]))),
		);

		if (!(embeds.data instanceof Float32Array)) {
			throw new TypeError("The vision model did not return float32 embeddings");
		}

		const embedded = unitLength([...embeds.data]);

		const logits = labelEmbeddings.embeddings.map((label) => {
			const similarity = label.reduce(
				(sum, value, index) => sum + value * (embedded[index] ?? 0),
				0,
			);

			return logitScale * similarity;
		});

		const highest = Math.max(...logits);
		const weights = logits.map((logit) => Math.exp(logit - highest));

		return (weights[0] ?? 0) / weights.reduce((sum, weight) => sum + weight, 0);
	};
};
