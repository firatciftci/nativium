---
title: Audio and video
---

The audio and video APIs work as they do in Chrome on Android. Nativium uses each platform's native audio and video stack: Core Audio, AVFoundation, and VideoToolbox on iOS, and AAudio, ExoPlayer, and MediaCodec on Android. Each API lives in its own native unit, so your app includes only the ones it uses.

## Web Audio

Nativium has `AudioContext`, `OfflineAudioContext`, `decodeAudioData()`, and every node that Chrome has. Among them are `AudioWorkletNode`, `ScriptProcessorNode`, and the media stream and media element nodes. Libraries built on Web Audio, such as Howler.js, run unmodified.

An `AudioContext` follows Chrome on Android's autoplay policy. A context that you create before the user has tapped the page starts suspended. After a tap, `resume()` or starting a source node starts it.

`audioContext.audioWorklet.addModule()` loads your processors into a worklet scope of their own, which runs on its own thread. Because the audio thread waits for your `process()` method to return for each block of 128 frames, as it does in Chrome, keep `process()` short and allocation-free. A realtime context outputs silence until its processor is ready.

`createMediaStreamSource()` plays a stream's audio track, from the microphone or a WebRTC peer, into the graph. `createMediaStreamDestination()` gives you a stream, which you can record with `MediaRecorder` or send to a peer.

`createMediaElementSource()` sends the sound of an `<audio>` or `<video>` element into the graph instead of the speaker, after the element's `volume` and `muted` apply. It works with players built on Media Source Extensions (such as hls.js). As in Chrome, an element that plays a `srcObject` stream gives the node silence, so use `createMediaStreamSource()` for a stream.

`setSinkId("")` keeps the speaker, and `setSinkId({ type: "none" })` runs the graph without any output, as Chrome on Android does. `playbackStats` reports underruns and output latency.

## Media Source Extensions

`MediaSource` and `SourceBuffer` support fragmented MP4 with H.264, HEVC, and AAC on both platforms, plus VP9 and AV1 on Android. Players built on Media Source Extensions, such as hls.js and dash.js, can switch levels during playback.

`navigator.mediaCapabilities` uses the same codec list for `decodingInfo()` and `encodingInfo()`. It reports H.264 and HEVC as power efficient because phones decode them in hardware.

## Recording

`MediaRecorder` records a camera, a microphone, a canvas, or a Web Audio stream into WebM, Matroska, or MP4. `isTypeSupported()` gives the same answers as Chrome on Android, which decides which codecs a phone can record. H.264 is the default for `video/mp4` and `video/x-matroska` when the device has an H.264 encoder, and VP8, VP9, AV1, Opus, and AAC are available too. When you pass a `timeslice`, every chunk plays from the start of the recording. Without one, the recording you get when it stops is seekable.

Recording a canvas doesn't ask for camera or microphone permission.

## Picture in picture

`video.requestPictureInPicture()` works on iOS and on Android 11 and later, where Chrome offers it. On Android 9 and 10, `document.pictureInPictureEnabled` is `false`.

As in Chrome, a request requires a tap unless a video is already in picture in picture. The video keeps playing in the window when the user leaves your app.

## Playback quality and controls

`video.getVideoPlaybackQuality()` reports how many frames the decoder rendered and how many it dropped.

On Android, `controlslist="nofullscreen"` removes the fullscreen button from the controls. iOS ignores `controlslist`, as Safari does.
