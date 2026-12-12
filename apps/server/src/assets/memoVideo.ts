// @effect-diagnostics nodeBuiltinImport:off - AVFoundation helper uses an abortable execFile with a hard timeout.
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

// AVFoundation reads the original movie locally. Avoid a shell, user paths in
// source, and a dependency on a globally installed ffmpeg.
const split = `
import Foundation
import AVFoundation
import ImageIO
import UniformTypeIdentifiers
let asset = AVURLAsset(url: URL(fileURLWithPath: CommandLine.arguments[1]))
let seconds = asset.duration.seconds
guard seconds.isFinite, seconds > 0, seconds <= 360, !asset.tracks(withMediaType: .audio).isEmpty else { exit(1) }
let frames = AVAssetImageGenerator(asset: asset)
frames.appliesPreferredTrackTransform = true
frames.maximumSize = CGSize(width: 768, height: 768)
frames.requestedTimeToleranceBefore = .zero
frames.requestedTimeToleranceAfter = .zero
for index in 0..<8 {
  let time = CMTime(seconds: seconds * (Double(index) + 0.5) / 8, preferredTimescale: 600)
  let image = try frames.copyCGImage(at: time, actualTime: nil)
  let url = URL(fileURLWithPath: "frame-\\(index).jpg")
  guard let writer = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { exit(1) }
  CGImageDestinationAddImage(writer, image, nil)
  guard CGImageDestinationFinalize(writer) else { exit(1) }
}
guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { exit(1) }
export.outputURL = URL(fileURLWithPath: "track.m4a")
export.outputFileType = .m4a
let done = DispatchSemaphore(value: 0)
export.exportAsynchronously { done.signal() }
done.wait()
guard export.status == .completed else { exit(1) }
`;

export async function splitMemo(directory: string, file: string, signal: AbortSignal) {
  await NodeUtil.promisify(NodeChildProcess.execFile)("/usr/bin/swift", ["-e", split, file], {
    cwd: directory,
    signal,
    timeout: 45000,
    env: { PATH: "/usr/bin:/bin", HOME: process.env.HOME },
  });
  return {
    audio: NodePath.join(directory, "track.m4a"),
    frames: Array.from({ length: 8 }, (_, i) => NodePath.join(directory, `frame-${i}.jpg`)),
  };
}
