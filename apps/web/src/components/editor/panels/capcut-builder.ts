import { getSpeedEngine, type FitMode } from "@openreel/core";
import { useProjectStore } from "../../../stores/project-store";
import { useTimelineStore } from "../../../stores/timeline-store";

const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".avi",
  ".m4v",
  ".3gp",
]);

const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".aac",
  ".m4a",
  ".ogg",
  ".flac",
  ".opus",
  ".wma",
]);

const hasMatchingExtension = (name: string, extensions: Set<string>): boolean => {
  const dotIndex = name.lastIndexOf(".");
  if (dotIndex < 0) return false;
  return extensions.has(name.slice(dotIndex).toLowerCase());
};

export const isVideoFile = (file: File): boolean =>
  file.type.startsWith("video/") || hasMatchingExtension(file.name, VIDEO_EXTENSIONS);

export const isAudioFile = (file: File): boolean =>
  file.type.startsWith("audio/") || hasMatchingExtension(file.name, AUDIO_EXTENSIONS);

/**
 * Picks `count` random videos from `files`.
 * If `files.length < count`, repeats previously picked videos in order until `count` is reached.
 */
export const pickRandomVideos = (
  files: readonly File[],
  count: number,
  rng: () => number = Math.random,
): File[] => {
  if (files.length === 0 || count <= 0) return [];
  const shuffled = [...files];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  if (shuffled.length >= count) {
    return shuffled.slice(0, count);
  }
  const result = [...shuffled];
  while (result.length < count) {
    result.push(shuffled[result.length % shuffled.length]);
  }
  return result;
};

export const pickRandomAudio = (
  files: readonly File[],
  rng: () => number = Math.random,
): File | null => {
  if (files.length === 0) return null;
  return files[Math.floor(rng() * files.length)];
};

export interface GridCellTransform {
  index: number;
  row: number;
  col: number;
  rows: number;
  colsInRow: number;
  position: { x: number; y: number };
  scale: { x: number; y: number };
  anchor: { x: number; y: number };
  fitMode: FitMode;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropMargins {
  /** Fraction of source height to cut from top (0 to 0.45) */
  top: number;
  /** Fraction of source height to cut from bottom (0 to 0.45) */
  bottom: number;
  /** Fraction of source width to cut from left (0 to 0.45) */
  left: number;
  /** Fraction of source width to cut from right (0 to 0.45) */
  right: number;
}

/**
 * Computes a normalized crop rectangle so that the visible source region
 * matches the target cell's aspect ratio without stretching or squishing,
 * while safely trimming user-defined margins (e.g. to eliminate watermarks/logos).
 */
export const computeCoverCrop = (
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  margins?: Partial<CropMargins>,
): CropRect => {
  if (
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    targetWidth <= 0 ||
    targetHeight <= 0
  ) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  const safeTop = Math.max(0, Math.min(0.45, margins?.top ?? 0));
  const safeBottom = Math.max(0, Math.min(0.45, margins?.bottom ?? 0));
  const safeLeft = Math.max(0, Math.min(0.45, margins?.left ?? 0));
  const safeRight = Math.max(0, Math.min(0.45, margins?.right ?? 0));

  const availableW = Math.max(0.1, 1 - safeLeft - safeRight);
  const availableH = Math.max(0.1, 1 - safeTop - safeBottom);

  const effectiveSourceWidth = sourceWidth * availableW;
  const effectiveSourceHeight = sourceHeight * availableH;

  const sourceAspect = effectiveSourceWidth / effectiveSourceHeight;
  const targetAspect = targetWidth / targetHeight;

  let regionCropW = availableW;
  let regionCropH = availableH;
  let regionCropX = safeLeft;
  let regionCropY = safeTop;

  if (sourceAspect > targetAspect) {
    // Usable area is wider than target cell: crop width from usable region center
    const fitW = targetAspect / sourceAspect;
    regionCropW = availableW * fitW;
    regionCropX = safeLeft + (availableW - regionCropW) / 2;
  } else if (sourceAspect < targetAspect) {
    // Usable area is taller than target cell: crop height from usable region center
    const fitH = sourceAspect / targetAspect;
    regionCropH = availableH * fitH;
    regionCropY = safeTop + (availableH - regionCropH) / 2;
  }

  return {
    x: Math.max(0, Math.min(1, regionCropX)),
    y: Math.max(0, Math.min(1, regionCropY)),
    width: Math.max(0.01, Math.min(1, regionCropW)),
    height: Math.max(0.01, Math.min(1, regionCropH)),
  };
};

/**
 * Computes a full-canvas grid layout for `count` parallel videos.
 * Every row fills 100% of the width and all rows fill 100% of the height with no gaps.
 */
export const computeGridLayout = (
  count: number,
  canvasWidth: number,
  canvasHeight: number,
): GridCellTransform[] => {
  if (count <= 0) return [];
  const safeW = Math.max(1, canvasWidth);
  const safeH = Math.max(1, canvasHeight);
  const rows =
    count === 1
      ? 1
      : Math.max(1, Math.min(count, Math.round(Math.sqrt(count * (safeH / safeW)))));

  const baseCols = Math.floor(count / rows);
  const extra = count % rows;
  const cells: GridCellTransform[] = [];
  let index = 0;

  for (let r = 0; r < rows; r++) {
    const colsInRow = baseCols + (r < extra ? 1 : 0);
    const cellWidthNorm = 1 / colsInRow;
    const cellHeightNorm = 1 / rows;
    const centerYNorm = (r + 0.5) / rows;

    for (let c = 0; c < colsInRow; c++) {
      const centerXNorm = (c + 0.5) / colsInRow;
      cells.push({
        index,
        row: r,
        col: c,
        rows,
        colsInRow,
        position: {
          x: (centerXNorm - 0.5) * safeW,
          y: (centerYNorm - 0.5) * safeH,
        },
        scale: {
          x: cellWidthNorm,
          y: cellHeightNorm,
        },
        anchor: { x: 0.5, y: 0.5 },
        fitMode: "stretch",
      });
      index++;
    }
  }

  return cells;
};

export interface BuildCapCutTimelineOptions {
  videoFiles: readonly File[];
  audioFile?: File | null;
  videoCount: number;
  durationSeconds: number;
  speed: number;
  muteVideoAudio: boolean;
  cropMargins?: CropMargins;
  onProgress?: (message: string) => void;
}

export interface BuildCapCutTimelineResult {
  placedVideoCount: number;
  usedAudioName: string | null;
}

const findNewTrackId = (beforeIds: Set<string>, type: "video" | "audio"): string | null => {
  const tracks = useProjectStore.getState().project.timeline.tracks;
  const created = tracks.find((t) => !beforeIds.has(t.id) && t.type === type);
  return created?.id ?? null;
};

const findNewClipId = (trackId: string, beforeClipIds: Set<string>): string | null => {
  const track = useProjectStore
    .getState()
    .project.timeline.tracks.find((t) => t.id === trackId);
  const created = track?.clips.find((c) => !beforeClipIds.has(c.id));
  return created?.id ?? null;
};

const importFileCached = async (
  file: File,
  cache: Map<File, string>,
): Promise<string> => {
  const existing = cache.get(file);
  if (existing) return existing;

  const beforeIds = new Set(
    useProjectStore.getState().project.mediaLibrary.items.map((m) => m.id),
  );
  const result = await useProjectStore.getState().importMedia(file);
  if (!result.success) {
    throw new Error(result.error?.message || `Không thể import file ${file.name}`);
  }
  const added = useProjectStore
    .getState()
    .project.mediaLibrary.items.find((m) => !beforeIds.has(m.id));
  if (!added) {
    throw new Error(`Không tìm thấy media sau khi import ${file.name}`);
  }
  cache.set(file, added.id);
  return added.id;
};

export const buildCapCutTimeline = async ({
  videoFiles,
  audioFile,
  videoCount,
  durationSeconds,
  speed,
  muteVideoAudio,
  cropMargins,
  onProgress,
}: BuildCapCutTimelineOptions): Promise<BuildCapCutTimelineResult> => {
  if (videoFiles.length === 0) {
    throw new Error("Vui lòng chọn thư mục có ít nhất 1 video.");
  }
  const safeCount = Math.max(1, Math.floor(videoCount));
  const safeDuration = Math.max(0.5, durationSeconds);
  const safeSpeed = Math.max(0.1, Math.min(20, speed));

  const selectedVideos = pickRandomVideos(videoFiles, safeCount);
  const mediaIdCache = new Map<File, string>();

  for (let i = 0; i < selectedVideos.length; i++) {
    const file = selectedVideos[i];
    onProgress?.(`Đang import video (${i + 1}/${selectedVideos.length}): ${file.name}`);
    await importFileCached(file, mediaIdCache);
  }

  let audioMediaId: string | null = null;
  if (audioFile) {
    onProgress?.(`Đang import âm thanh: ${audioFile.name}`);
    audioMediaId = await importFileCached(audioFile, mediaIdCache);
  }

  const store = useProjectStore.getState();
  const previousTrackIds = store.project.timeline.tracks.map((t) => t.id);
  const { width: canvasWidth, height: canvasHeight } = store.project.settings;
  const cells = computeGridLayout(selectedVideos.length, canvasWidth, canvasHeight);

  for (let i = 0; i < selectedVideos.length; i++) {
    onProgress?.(`Đang xếp video lên timeline (${i + 1}/${selectedVideos.length})...`);
    const file = selectedVideos[i];
    const mediaId = mediaIdCache.get(file)!;
    const mediaItem = useProjectStore.getState().getMediaItem(mediaId);
    const sourceDuration = Math.max(0.1, mediaItem?.metadata?.duration || safeDuration);

    const beforeTrackIds = new Set(
      useProjectStore.getState().project.timeline.tracks.map((t) => t.id),
    );
    const trackRes = await useProjectStore
      .getState()
      .addTrack("video", undefined, { name: `Cáp cứt ${i + 1}` });
    if (!trackRes.success) {
      throw new Error(trackRes.error?.message || "Không thể tạo track video");
    }
    const trackId = findNewTrackId(beforeTrackIds, "video");
    if (!trackId) continue;

    if (muteVideoAudio) {
      await useProjectStore.getState().muteTrack(trackId, true);
    }

    const cell = cells[i];
    const sourceWidth = mediaItem?.metadata?.width || canvasWidth;
    const sourceHeight = mediaItem?.metadata?.height || canvasHeight;
    const crop = computeCoverCrop(
      sourceWidth,
      sourceHeight,
      cell.scale.x * canvasWidth,
      cell.scale.y * canvasHeight,
      cropMargins,
    );
    let cursor = 0;
    let safety = 0;

    while (cursor < safeDuration - 0.01 && safety < 100) {
      safety++;
      const beforeClipIds = new Set(
        (useProjectStore
          .getState()
          .project.timeline.tracks.find((t) => t.id === trackId)?.clips ?? []
        ).map((c) => c.id),
      );

      const addRes = await useProjectStore
        .getState()
        .addClip(trackId, mediaId, cursor);
      if (!addRes.success) break;

      const clipId = findNewClipId(trackId, beforeClipIds);
      if (!clipId) break;

      const remainingTimeline = safeDuration - cursor;
      const sourceSpan = Math.min(sourceDuration, remainingTimeline * safeSpeed);
      if (sourceSpan < sourceDuration - 0.001) {
        await useProjectStore.getState().trimClip(clipId, 0, sourceSpan);
      }

      await useProjectStore.getState().executeAction({
        type: "clip/setSpeed",
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        params: { clipId, speed: safeSpeed },
      });
      if (safeSpeed !== 1) {
        getSpeedEngine().setClipSpeed(clipId, safeSpeed, sourceSpan);
      }

      await useProjectStore.getState().updateClipTransform(clipId, {
        position: cell.position,
        scale: cell.scale,
        anchor: cell.anchor,
        fitMode: cell.fitMode,
        crop,
      });

      cursor += sourceSpan / safeSpeed;
    }
  }

  if (audioMediaId && audioFile) {
    onProgress?.(`Đang xếp âm thanh: ${audioFile.name}...`);
    const audioItem = useProjectStore.getState().getMediaItem(audioMediaId);
    const audioDuration = Math.max(0.1, audioItem?.metadata?.duration || safeDuration);

    const beforeTrackIds = new Set(
      useProjectStore.getState().project.timeline.tracks.map((t) => t.id),
    );
    const audioTrackRes = await useProjectStore
      .getState()
      .addTrack("audio", undefined, { name: "Cáp cứt Audio" });
    if (audioTrackRes.success) {
      const audioTrackId = findNewTrackId(beforeTrackIds, "audio");
      if (audioTrackId) {
        let cursor = 0;
        let safety = 0;
        while (cursor < safeDuration - 0.01 && safety < 100) {
          safety++;
          const beforeClipIds = new Set(
            (useProjectStore
              .getState()
              .project.timeline.tracks.find((t) => t.id === audioTrackId)?.clips ?? []
            ).map((c) => c.id),
          );
          const addRes = await useProjectStore
            .getState()
            .addClip(audioTrackId, audioMediaId, cursor);
          if (!addRes.success) break;

          const clipId = findNewClipId(audioTrackId, beforeClipIds);
          if (!clipId) break;

          const remaining = safeDuration - cursor;
          const usedSpan = Math.min(audioDuration, remaining);
          if (usedSpan < audioDuration - 0.001) {
            await useProjectStore.getState().trimClip(clipId, 0, usedSpan);
          }
          cursor += usedSpan;
        }
      }
    }
  }

  // Remove old tracks from before this build so repeated runs stay clean
  for (const oldTrackId of previousTrackIds) {
    await useProjectStore.getState().removeTrack(oldTrackId);
  }

  useTimelineStore.getState().setPlayheadPosition(0);

  return {
    placedVideoCount: selectedVideos.length,
    usedAudioName: audioFile?.name ?? null,
  };
};
