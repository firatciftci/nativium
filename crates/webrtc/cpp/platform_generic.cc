#include "engine.h"

#include "api/video_codecs/builtin_video_decoder_factory.h"
#include "api/video_codecs/builtin_video_encoder_factory.h"
#include "modules/audio_device/include/test_audio_device.h"

namespace nativium::webrtc_unit {

webrtc::scoped_refptr<webrtc::AudioDeviceModule> audioDevice(const webrtc::Environment &env) {
  return webrtc::TestAudioDeviceModule::Create(env, webrtc::TestAudioDeviceModule::CreatePulsedNoiseCapturer(0, 48000, 1),
                                               webrtc::TestAudioDeviceModule::CreateDiscardRenderer(48000, 2));
}

std::unique_ptr<webrtc::VideoEncoderFactory> videoEncoders() { return webrtc::CreateBuiltinVideoEncoderFactory(); }

std::unique_ptr<webrtc::VideoDecoderFactory> videoDecoders() { return webrtc::CreateBuiltinVideoDecoderFactory(); }

}
