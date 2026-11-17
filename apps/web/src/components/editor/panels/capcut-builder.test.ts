import { describe, expect, it } from "vitest";
import {
  computeCoverCrop,
  computeGridLayout,
  isAudioFile,
  isVideoFile,
  pickRandomAudio,
  pickRandomVideos,
} from "./capcut-builder";

const makeFile = (name: string, type = "") =>
  new File(["data"], name, { type });

describe("capcut-builder", () => {
  it("filters video and audio files by MIME type or extension", () => {
    expect(isVideoFile(makeFile("clip.mp4", "video/mp4"))).toBe(true);
    expect(isVideoFile(makeFile("clip.MOV"))).toBe(true);
    expect(isVideoFile(makeFile("song.mp3", "audio/mpeg"))).toBe(false);

    expect(isAudioFile(makeFile("song.mp3", "audio/mpeg"))).toBe(true);
    expect(isAudioFile(makeFile("voice.WAV"))).toBe(true);
    expect(isAudioFile(makeFile("clip.mp4", "video/mp4"))).toBe(false);
  });

  it("picks requested random videos and repeats prior ones when folder has fewer videos", () => {
    const twoVideos = [makeFile("a.mp4"), makeFile("b.mp4")];
    const picked5 = pickRandomVideos(twoVideos, 5, () => 0.4);
    expect(picked5).toHaveLength(5);
    expect(new Set(picked5).size).toBe(2);

    const fourVideos = [
      makeFile("1.mp4"),
      makeFile("2.mp4"),
      makeFile("3.mp4"),
      makeFile("4.mp4"),
    ];
    const picked2 = pickRandomVideos(fourVideos, 2, () => 0.5);
    expect(picked2).toHaveLength(2);
    expect(new Set(picked2).size).toBe(2);
  });

  it("picks a random audio file or null when empty", () => {
    expect(pickRandomAudio([])).toBeNull();
    const audios = [makeFile("a.mp3"), makeFile("b.mp3")];
    expect(pickRandomAudio(audios, () => 0.9)?.name).toBe("b.mp3");
  });

  it("computes parallel grid layout that stretches to cover 100% of the canvas", () => {
    const cells4 = computeGridLayout(4, 1920, 1080);
    expect(cells4).toHaveLength(4);
    expect(cells4[0].rows).toBe(2);
    expect(cells4[0].colsInRow).toBe(2);
    expect(cells4[0].fitMode).toBe("stretch");
    expect(cells4[0].scale).toEqual({ x: 0.5, y: 0.5 });
    expect(cells4[0].position).toEqual({ x: -480, y: -270 });
    expect(cells4[3].position).toEqual({ x: 480, y: 270 });

    // Odd count (5) on 16:9 fills every row completely with no empty slots
    const cells5 = computeGridLayout(5, 1920, 1080);
    expect(cells5).toHaveLength(5);
    const totalAreaNorm = cells5.reduce(
      (sum, c) => sum + c.scale.x * c.scale.y,
      0,
    );
    expect(totalAreaNorm).toBeCloseTo(1, 6);
  });

  it("computes center-crop so videos fill cells without aspect distortion", () => {
    // 16:9 video (1920x1080) placed into half-width cell (960x1080) -> crop width to 0.5
    const wideInTall = computeCoverCrop(1920, 1080, 960, 1080);
    expect(wideInTall.x).toBeCloseTo(0.25, 5);
    expect(wideInTall.y).toBe(0);
    expect(wideInTall.width).toBeCloseTo(0.5, 5);
    expect(wideInTall.height).toBe(1);

    // 9:16 video (1080x1920) placed into 16:9 cell (1920x1080) -> crop height
    const tallInWide = computeCoverCrop(1080, 1920, 1920, 1080);
    expect(tallInWide.x).toBe(0);
    expect(tallInWide.width).toBe(1);
    expect(tallInWide.height).toBeCloseTo((9 / 16) / (16 / 9), 5);
    expect(tallInWide.y).toBeCloseTo((1 - tallInWide.height) / 2, 5);

    // Matching aspect ratio -> no crop
    expect(computeCoverCrop(1920, 1080, 960, 540)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
});
