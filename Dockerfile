# syntax=docker/dockerfile:1
# Dokploy builds every service from this file, one target each: api, scheduler, web.

# Set by BuildKit to the platform being built; picks the gpu-tools stage.
ARG TARGETARCH

FROM oven/bun:1.4.4 AS base
WORKDIR /app

# bun install reads bun.lock against every workspace, so each stage that
# installs gets all manifests; --filter decides which ones get dependencies.
FROM base AS manifests
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/package.json
COPY apps/scheduler/package.json apps/scheduler/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/sdk/package.json packages/sdk/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY patches patches

# Only the scheduler runs CLIP on episode stills (packages/core/src/tmdb/stills.ts
# imports it lazily), so the API drops transformers and its ~430 MB onnxruntime.
FROM manifests AS api-dependencies
RUN bun install --production --frozen-lockfile --filter @sora/api \
	&& rm -rf node_modules/.bun/@huggingface+transformers@* node_modules/.bun/onnxruntime-*

# Transformers.js carries the onnxruntime-web code it runs in Node inside its
# own bundle, and onnxruntime-node ships binaries for every platform, so only
# this platform's binaries stay (~380 MB less to copy and export).
FROM manifests AS scheduler-dependencies
RUN bun install --production --frozen-lockfile --filter @sora/scheduler \
	&& rm -rf node_modules/.bun/onnxruntime-web@* \
	&& find node_modules/.bun/onnxruntime-node@*/node_modules/onnxruntime-node/bin -mindepth 3 -maxdepth 3 -type d \
		! -path "*/linux/$(bun -p process.arch)" -exec rm -rf {} +

# The web build inlines the workspace packages, so at runtime it only needs
# the npm packages in apps/web's dependencies.
FROM manifests AS web-dependencies
RUN bun install --production --frozen-lockfile --filter @sora/web

FROM manifests AS web-build
RUN bun install --frozen-lockfile
COPY . .
ENV NODE_ENV=production
WORKDIR /app/apps/web
RUN SORA_API_URL=http://127.0.0.1:3000 bun run --bun build

FROM base AS runtime
ENV NODE_ENV=production
COPY tsconfig.json ./

FROM runtime AS api
COPY --from=api-dependencies /app /app
COPY packages/shared packages/shared
COPY packages/core packages/core
COPY apps/api apps/api
ENV HOST=0.0.0.0 PORT=3000
USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD bun -e "const r = await fetch('http://127.0.0.1:3000/live', { redirect: 'manual', signal: AbortSignal.timeout(3000) }); process.exit(r.status === 200 ? 0 : 1)"
CMD ["sh", "-c", "bun packages/core/src/database/migrate.ts && exec bun apps/api/src/main.ts"]

# Reads episode stills for title cards and text, so none is shown with them.
# The model is fetched at build time so a new container does not fetch it again.
FROM scheduler-dependencies AS still-model
COPY packages/core/src/tmdb/still-model.ts packages/core/src/tmdb/still-labels.generated.json packages/core/src/tmdb/
RUN cd packages/core \
	&& bun -e "import { loadStillModel } from './src/tmdb/still-model.ts'; await loadStillModel('/opt/clip')"

# Skip detection reads each video's audio with ffmpeg. It sits below the app
# in the scheduler and builds from the bare base, so neither an app change nor
# a tsconfig change rebuilds it. A static build: Debian's ffmpeg package pulls
# in ~200 libraries for what is only ever audio decoding from a pipe here.
FROM base AS audio-tools
COPY --from=mwader/static-ffmpeg:9.0.2-1 /ffmpeg /usr/local/bin/ffmpeg

# The graphics card tools: Real-ESRGAN upscales backdrops on request, and
# whisper.cpp hears what each dub says so its subtitles can be timed to it.
# Both run on the graphics card only: the scheduler needs /dev/dri, so it runs
# under Docker Compose, not Swarm. Trixie's Mesa 25.0 hangs the homelab's
# Radeon Vega 8 on the upscaling model; backports' Mesa 26 runs it. The
# software Vulkan driver is removed, so without a graphics card both stop
# instead of holding every processor for an hour.
# Real-ESRGAN only publishes an x86-64 Linux build. The download is checked
# against its hash and unpacked with Python's zipfile, so no curl or unzip.
FROM scratch AS realesrgan-download
ADD --checksum=sha256:e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96 \
	https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip /realesrgan.zip

# whisper.cpp's source and the English-only small model, both checked
# against their hashes. The model's download is pinned to a revision.
FROM scratch AS whisper-download
ADD --checksum=sha256:7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445 \
	https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.6.tar.gz /whisper.tar.gz
ADD --checksum=sha256:c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d \
	https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.en.bin /ggml-small.en.bin

# Debian packages whisper.cpp only in unstable, so it is built here, on the
# same base as the scheduler, as one static executable with the Vulkan
# backend. It builds from the bare base and only its own download, so an app
# change never rebuilds it.
FROM base AS whisper-build
ARG DEBIAN_FRONTEND=noninteractive
RUN --mount=type=bind,from=whisper-download,target=/tmp/whisper \
	apt-get update \
	&& apt-get install -y --no-install-recommends cmake g++ make libvulkan-dev glslc spirv-headers \
	&& mkdir /src \
	&& tar -xzf /tmp/whisper/whisper.tar.gz -C /src --strip-components=1 \
	&& cmake -S /src -B /build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
		-DGGML_VULKAN=ON -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF \
	&& cmake --build /build --target whisper-cli -j 4 \
	&& install -D /build/bin/whisper-cli /opt/whisper/whisper-cli

FROM audio-tools AS gpu-tools-amd64
ARG DEBIAN_FRONTEND=noninteractive
RUN --mount=type=bind,from=realesrgan-download,target=/tmp/realesrgan \
	echo "deb http://deb.debian.org/debian trixie-backports main" > /etc/apt/sources.list.d/trixie-backports.list \
	&& apt-get update \
	&& apt-get install -y --no-install-recommends python3 libvulkan1 libgomp1 \
	&& apt-get install -y --no-install-recommends -t trixie-backports mesa-vulkan-drivers \
	&& rm -rf /var/lib/apt/lists/* \
	&& rm /usr/share/vulkan/icd.d/lvp_icd*.json \
	&& python3 -m zipfile -e /tmp/realesrgan/realesrgan.zip /opt/realesrgan \
	&& chmod +x /opt/realesrgan/realesrgan-ncnn-vulkan
ENV REALESRGAN_BINARY=/opt/realesrgan/realesrgan-ncnn-vulkan
COPY --from=whisper-build /opt/whisper/whisper-cli /opt/whisper/whisper-cli
COPY --from=whisper-download --chmod=644 /ggml-small.en.bin /opt/whisper/ggml-small.en.bin
ENV WHISPER_BINARY=/opt/whisper/whisper-cli
# ggml's Vulkan shaders compute in 16-bit floats where the GPU can. On the
# homelab's Vega 8 that changed what whisper.cpp heard: Solo Leveling E1 came
# out 15.8% different from the CPU's words, with repeated lines, and 83% of
# its lines timed against 90%. In 32-bit floats the words match the CPU's
# exactly, for about 15% more time.
ENV GGML_VK_DISABLE_F16=1

# On arm64, REALESRGAN_BINARY and WHISPER_BINARY stay unset, so upscaling a
# backdrop fails with its message, and dubs are not transcribed, instead of
# crashing on an x86-64 binary.
FROM audio-tools AS gpu-tools-arm64

# The scheduler, with skip detection, backdrop upscaling and dub transcription.
FROM gpu-tools-${TARGETARCH} AS scheduler
ENV NODE_ENV=production
COPY --from=scheduler-dependencies /app /app
COPY tsconfig.json ./
COPY --from=still-model --chown=bun /opt/clip /opt/clip
ENV STILL_MODEL_DIR=/opt/clip
COPY packages/shared packages/shared
COPY packages/core packages/core
COPY apps/scheduler apps/scheduler
USER bun
# Migrates before it starts, as the API does, so on a database the check
# refuses it exits rather than running against a schema it does not match.
CMD ["sh", "-c", "bun packages/core/src/database/migrate.ts && exec bun apps/scheduler/src/main.ts"]

FROM runtime AS web
COPY --from=web-dependencies /app /app
WORKDIR /app/apps/web
COPY --from=web-build /app/apps/web/build build
USER bun
# Room for a library import: a long history is a few megabytes of JSON.
ENV HOST=0.0.0.0 PORT=3000 BODY_SIZE_LIMIT=25M
EXPOSE 3000
# Keep Swarm's health status independent of temporary API and database outages.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD bun -e "const r = await fetch('http://127.0.0.1:3000/live', { redirect: 'manual', signal: AbortSignal.timeout(3000) }); process.exit(r.status === 200 ? 0 : 1)"
CMD ["bun", "build/index.js"]
