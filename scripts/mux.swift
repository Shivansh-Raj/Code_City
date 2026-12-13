// swift scripts/mux.swift <video.mp4> <audio.m4a> <out.mp4>
// Adds an audio track to a finished MP4 without re-encoding the video (macOS AVFoundation, no extra tools).
import AVFoundation
let a = CommandLine.arguments
let v = AVURLAsset(url: URL(fileURLWithPath: a[1])), au = AVURLAsset(url: URL(fileURLWithPath: a[2]))
let comp = AVMutableComposition()
let dur = v.duration
try comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!.insertTimeRange(CMTimeRange(start: .zero, duration: dur), of: v.tracks(withMediaType: .video)[0], at: .zero)
try comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)!.insertTimeRange(CMTimeRange(start: .zero, duration: min(dur, au.duration)), of: au.tracks(withMediaType: .audio)[0], at: .zero)
try? FileManager.default.removeItem(atPath: a[3])
let ex = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetPassthrough)!
ex.outputURL = URL(fileURLWithPath: a[3]); ex.outputFileType = .mp4
let sem = DispatchSemaphore(value: 0)
ex.exportAsynchronously { sem.signal() }
sem.wait()
print(ex.status == .completed ? "wrote \(a[3])" : "FAILED \(String(describing: ex.error))")
