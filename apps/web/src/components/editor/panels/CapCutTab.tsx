import React, { useMemo, useRef, useState } from "react";
import {
  FolderOpen,
  Music,
  Video,
  Shuffle,
  Download,
  Play,
  Loader2,
} from "@/icons/lucide-compat";
import { useProjectStore } from "../../../stores/project-store";
import { useUIStore } from "../../../stores/ui-store";
import { toast } from "../../../stores/notification-store";
import {
  buildCapCutTimeline,
  computeGridLayout,
  isAudioFile,
  isVideoFile,
  pickRandomAudio,
} from "./capcut-builder";

const SPEED_PRESETS = [0.5, 1, 1.5, 2];

interface ScannedFolder {
  folderName: string;
  files: File[];
}

const collectFilesFromDirectoryHandle = async (
  dirHandle: FileSystemDirectoryHandle,
): Promise<File[]> => {
  const collected: File[] = [];
  const entries = (
    dirHandle as unknown as {
      values: () => AsyncIterable<FileSystemHandle>;
    }
  ).values();

  for await (const entry of entries) {
    if (entry.kind === "file") {
      const file = await (entry as FileSystemFileHandle).getFile();
      collected.push(file);
    } else if (entry.kind === "directory") {
      const nested = await collectFilesFromDirectoryHandle(
        entry as FileSystemDirectoryHandle,
      );
      collected.push(...nested);
    }
  }
  return collected;
};

const extractFolderNameFromFileList = (files: FileList): string => {
  const first = files[0] as (File & { webkitRelativePath?: string }) | undefined;
  const rel = first?.webkitRelativePath;
  if (rel && rel.includes("/")) {
    return rel.split("/")[0];
  }
  return "Thư mục đã chọn";
};

export const CapCutTab: React.FC = () => {
  const { width: canvasWidth, height: canvasHeight } = useProjectStore(
    (state) => state.project.settings,
  );

  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);

  const [videoFolder, setVideoFolder] = useState<ScannedFolder | null>(null);
  const [audioFolder, setAudioFolder] = useState<ScannedFolder | null>(null);
  const [selectedAudio, setSelectedAudio] = useState<File | null>(null);

  const [videoCount, setVideoCount] = useState<number>(4);
  const [durationSeconds, setDurationSeconds] = useState<number>(10);
  const [speed, setSpeed] = useState<number>(1);
  const [muteVideoAudio, setMuteVideoAudio] = useState<boolean>(true);

  const [isBuilding, setIsBuilding] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>("");

  const pickDirectory = async (
    kind: "video" | "audio",
    fallbackInput: React.RefObject<HTMLInputElement | null>,
  ) => {
    const picker = (
      window as unknown as {
        showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle>;
      }
    ).showDirectoryPicker;

    if (typeof picker === "function") {
      try {
        const dirHandle = await picker();
        const allFiles = await collectFilesFromDirectoryHandle(dirHandle);
        if (kind === "video") {
          const videos = allFiles.filter(isVideoFile);
          setVideoFolder({ folderName: dirHandle.name, files: videos });
          if (videos.length === 0) {
            toast.warning("Không tìm thấy video nào trong thư mục này.");
          }
        } else {
          const audios = allFiles.filter(isAudioFile);
          setAudioFolder({ folderName: dirHandle.name, files: audios });
          setSelectedAudio(pickRandomAudio(audios));
          if (audios.length === 0) {
            toast.warning("Không tìm thấy file âm thanh nào trong thư mục này.");
          }
        }
        return;
      } catch (err) {
        if ((err as DOMException)?.name === "AbortError") return;
      }
    }

    fallbackInput.current?.click();
  };

  const handleFallbackFolderChange = (
    kind: "video" | "audio",
    fileList: FileList | null,
  ) => {
    if (!fileList || fileList.length === 0) return;
    const folderName = extractFolderNameFromFileList(fileList);
    const allFiles = Array.from(fileList);

    if (kind === "video") {
      const videos = allFiles.filter(isVideoFile);
      setVideoFolder({ folderName, files: videos });
      if (videos.length === 0) {
        toast.warning("Không tìm thấy video nào trong thư mục này.");
      }
    } else {
      const audios = allFiles.filter(isAudioFile);
      setAudioFolder({ folderName, files: audios });
      setSelectedAudio(pickRandomAudio(audios));
      if (audios.length === 0) {
        toast.warning("Không tìm thấy file âm thanh nào trong thư mục này.");
      }
    }
  };

  const handleRerollAudio = () => {
    if (!audioFolder || audioFolder.files.length === 0) return;
    setSelectedAudio(pickRandomAudio(audioFolder.files));
  };

  const gridCells = useMemo(
    () => computeGridLayout(Math.max(1, videoCount), canvasWidth, canvasHeight),
    [videoCount, canvasWidth, canvasHeight],
  );

  const gridRows = useMemo(() => {
    const map = new Map<number, typeof gridCells>();
    for (const cell of gridCells) {
      const list = map.get(cell.row) ?? [];
      list.push(cell);
      map.set(cell.row, list);
    }
    return Array.from(map.values());
  }, [gridCells]);

  const handleBuild = async (openExportAfter: boolean) => {
    if (!videoFolder || videoFolder.files.length === 0) {
      toast.error("Vui lòng chọn thư mục có chứa video.");
      return;
    }

    const audioToUse =
      selectedAudio ??
      (audioFolder && audioFolder.files.length > 0
        ? pickRandomAudio(audioFolder.files)
        : null);

    setIsBuilding(true);
    setStatusMessage("Đang chuẩn bị...");
    try {
      const result = await buildCapCutTimeline({
        videoFiles: videoFolder.files,
        audioFile: audioToUse,
        videoCount,
        durationSeconds,
        speed,
        muteVideoAudio,
        onProgress: setStatusMessage,
      });

      toast.success(
        `Đã dựng ${result.placedVideoCount} video song song${
          result.usedAudioName ? ` + âm thanh "${result.usedAudioName}"` : ""
        }.`,
      );

      if (openExportAfter) {
        useUIStore.getState().openModal("export");
      }
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Có lỗi khi dựng video.",
      );
    } finally {
      setIsBuilding(false);
      setStatusMessage("");
    }
  };

  const videoCountInFolder = videoFolder?.files.length ?? 0;
  const isRepeatingVideos =
    videoCountInFolder > 0 && videoCount > videoCountInFolder;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-4 py-3 space-y-4">
      <input
        ref={videoInputRef}
        type="file"
        className="hidden"
        multiple
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          handleFallbackFolderChange("video", e.target.files);
          e.target.value = "";
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        className="hidden"
        multiple
        {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
        onChange={(e) => {
          handleFallbackFolderChange("audio", e.target.files);
          e.target.value = "";
        }}
      />

      {/* 1. Folder Video */}
      <div className="rounded-lg border border-border bg-bg p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-fg flex items-center gap-1.5">
            <Video size={14} className="text-accent" />
            Thư mục Video
          </span>
          {videoFolder && (
            <span className="text-[11px] font-medium text-accent">
              {videoFolder.files.length} video
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={isBuilding}
          onClick={() => void pickDirectory("video", videoInputRef)}
          className="w-full flex items-center justify-center gap-2 rounded-md border border-border bg-bg-2 px-3 py-2 text-xs font-medium text-fg hover:border-accent/60 transition-colors disabled:opacity-50"
        >
          <FolderOpen size={14} />
          {videoFolder ? videoFolder.folderName : "Chọn quét folder Video"}
        </button>
      </div>

      {/* 2. Folder Âm thanh */}
      <div className="rounded-lg border border-border bg-bg p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-fg flex items-center gap-1.5">
            <Music size={14} className="text-accent" />
            Thư mục Âm thanh
          </span>
          {audioFolder && (
            <span className="text-[11px] font-medium text-accent">
              {audioFolder.files.length} file
            </span>
          )}
        </div>
        <button
          type="button"
          disabled={isBuilding}
          onClick={() => void pickDirectory("audio", audioInputRef)}
          className="w-full flex items-center justify-center gap-2 rounded-md border border-border bg-bg-2 px-3 py-2 text-xs font-medium text-fg hover:border-accent/60 transition-colors disabled:opacity-50"
        >
          <FolderOpen size={14} />
          {audioFolder ? audioFolder.folderName : "Chọn folder Âm thanh"}
        </button>
        {selectedAudio && (
          <div className="flex items-center justify-between gap-2 rounded bg-bg-2 px-2.5 py-1.5 text-[11px]">
            <span className="truncate text-fg-2" title={selectedAudio.name}>
              Random: <strong className="text-fg">{selectedAudio.name}</strong>
            </span>
            <button
              type="button"
              onClick={handleRerollAudio}
              disabled={isBuilding}
              title="Chọn ngẫu nhiên âm thanh khác"
              className="shrink-0 flex items-center gap-1 rounded px-1.5 py-0.5 text-accent hover:bg-selected"
            >
              <Shuffle size={12} />
              Đổi
            </button>
          </div>
        )}
      </div>

      {/* 3. Cấu hình thông số */}
      <div className="rounded-lg border border-border bg-bg p-3 space-y-3">
        <div>
          <label className="block text-[11px] font-medium text-fg-2 mb-1">
            Số lượng video lấy random
          </label>
          <input
            type="number"
            min={1}
            max={36}
            value={videoCount}
            disabled={isBuilding}
            onChange={(e) =>
              setVideoCount(Math.max(1, Math.min(36, Number(e.target.value) || 1)))
            }
            className="w-full rounded-md border border-border bg-bg-2 px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
          />
          {isRepeatingVideos && (
            <p className="mt-1 text-[10px] text-amber-400">
              Thư mục chỉ có {videoCountInFolder} video — sẽ tự động chọn lại
              video trước đó cho đủ {videoCount}.
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] font-medium text-fg-2 mb-1">
              Thời lượng (giây)
            </label>
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={durationSeconds}
              disabled={isBuilding}
              onChange={(e) =>
                setDurationSeconds(Math.max(0.5, Number(e.target.value) || 1))
              }
              className="w-full rounded-md border border-border bg-bg-2 px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-fg-2 mb-1">
              Tốc độ (x)
            </label>
            <input
              type="number"
              min={0.1}
              max={20}
              step={0.1}
              value={speed}
              disabled={isBuilding}
              onChange={(e) =>
                setSpeed(Math.max(0.1, Math.min(20, Number(e.target.value) || 1)))
              }
              className="w-full rounded-md border border-border bg-bg-2 px-2.5 py-1.5 text-xs text-fg focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div className="flex gap-1.5">
          {SPEED_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              disabled={isBuilding}
              onClick={() => setSpeed(preset)}
              className={`flex-1 rounded py-1 text-[11px] font-medium border transition-colors ${
                Math.abs(speed - preset) < 0.01
                  ? "border-accent bg-selected text-accent"
                  : "border-border bg-bg-2 text-fg-2 hover:text-fg"
              }`}
            >
              {preset}x
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs text-fg-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={muteVideoAudio}
            disabled={isBuilding}
            onChange={(e) => setMuteVideoAudio(e.target.checked)}
            className="rounded border-border accent-accent"
          />
          Tắt âm thanh gốc của các video
        </label>
      </div>

      {/* 4. Xem trước bố cục lưới song song */}
      <div className="rounded-lg border border-border bg-bg p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-fg-2">
            Bố cục song song ({canvasWidth}×{canvasHeight})
          </span>
          <span className="text-fg-muted">{videoCount} ô co giãn kín màn hình</span>
        </div>
        <div
          className="w-full rounded border border-border bg-bg-2 overflow-hidden flex flex-col gap-[2px] p-[2px]"
          style={{
            aspectRatio: `${canvasWidth} / ${canvasHeight}`,
            maxHeight: "140px",
          }}
        >
          {gridRows.map((rowCells, rIdx) => (
            <div key={rIdx} className="flex-1 flex gap-[2px] min-h-0">
              {rowCells.map((cell) => (
                <div
                  key={cell.index}
                  className="flex-1 rounded-[2px] bg-accent/20 border border-accent/40 flex items-center justify-center text-[10px] font-semibold text-accent"
                >
                  {cell.index + 1}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-md bg-selected px-3 py-2 text-xs text-accent">
          <Loader2 size={14} className="animate-spin shrink-0" />
          <span className="truncate">{statusMessage}</span>
        </div>
      )}

      {/* 5. Nút dựng & Xuất */}
      <div className="flex gap-2 pt-1 pb-2">
        <button
          type="button"
          disabled={isBuilding || !videoFolder || videoFolder.files.length === 0}
          onClick={() => void handleBuild(false)}
          className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-border bg-bg-2 px-3 py-2.5 text-xs font-semibold text-fg hover:border-accent/60 transition-colors disabled:opacity-40"
        >
          <Play size={14} />
          Dựng thử
        </button>
        <button
          type="button"
          disabled={isBuilding || !videoFolder || videoFolder.files.length === 0}
          onClick={() => void handleBuild(true)}
          className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-2.5 text-xs font-semibold text-white hover:opacity-90 transition-opacity disabled:opacity-40"
        >
          {isBuilding ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Download size={14} />
          )}
          Xuất video
        </button>
      </div>
    </div>
  );
};
