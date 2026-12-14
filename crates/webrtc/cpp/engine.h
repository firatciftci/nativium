#pragma once

#include <memory>

#include "api/audio/audio_device.h"
#include "api/environment/environment.h"
#include "api/scoped_refptr.h"
#include "api/video_codecs/video_decoder_factory.h"
#include "api/video_codecs/video_encoder_factory.h"

namespace nativium::webrtc_unit {

webrtc::scoped_refptr<webrtc::AudioDeviceModule> audioDevice(const webrtc::Environment &env);
std::unique_ptr<webrtc::VideoEncoderFactory> videoEncoders();
std::unique_ptr<webrtc::VideoDecoderFactory> videoDecoders();
void setSpeakerOpen(bool isOpen);
double speakerLevel();

}
