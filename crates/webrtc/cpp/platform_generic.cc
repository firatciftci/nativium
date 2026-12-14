#include "engine.h"

#include <atomic>
#include <cmath>
#include <cstdint>
#include <mutex>
#include <span>
#include <vector>

#include "api/video_codecs/builtin_video_decoder_factory.h"
#include "api/video_codecs/builtin_video_encoder_factory.h"
#include "modules/audio_device/include/test_audio_device.h"

#if defined(WEBRTC_IOS)
#include <AudioToolbox/AudioToolbox.h>
#elif defined(WEBRTC_ANDROID)
#include <aaudio/AAudio.h>
#endif

namespace nativium::webrtc_unit {

namespace {

constexpr int kRate = 48000;
constexpr int kChannels = 2;
constexpr size_t kCapacity = kRate * kChannels / 2;
constexpr size_t kTarget = kRate * kChannels / 25;

class Speaker {
 public:
  void write(std::span<const int16_t> data) {
    double sum = 0;
    for (int16_t sample : data) sum += static_cast<double>(sample) * sample;
    level_.store(data.empty() ? 0 : std::sqrt(sum / static_cast<double>(data.size())) / 32768.0);
    if (!open_.load()) return;
    std::lock_guard<std::mutex> guard(lock_);
    for (int16_t sample : data) {
      ring_[write_] = sample;
      write_ = (write_ + 1) % kCapacity;
      if (count_ == kCapacity)
        read_ = (read_ + 1) % kCapacity;
      else
        count_ += 1;
    }
  }

  void read(int16_t *out, size_t samples) {
    std::lock_guard<std::mutex> guard(lock_);
    if (!primed_ && count_ < kTarget) {
      std::fill(out, out + samples, 0);
      return;
    }
    primed_ = count_ > 0;
    for (size_t index = 0; index < samples; index += 1) {
      if (count_ == 0) {
        out[index] = 0;
        continue;
      }
      out[index] = ring_[read_];
      read_ = (read_ + 1) % kCapacity;
      count_ -= 1;
    }
  }

  double level() const { return level_.load(); }

  void setOpen(bool isOpen) {
    if (open_.exchange(isOpen) == isOpen) return;
    if (!isOpen) stop();
    {
      std::lock_guard<std::mutex> guard(lock_);
      read_ = 0;
      write_ = 0;
      count_ = 0;
      primed_ = false;
    }
    if (isOpen) start();
  }

 private:
#if defined(WEBRTC_IOS)
  static OSStatus pull(void *context, AudioUnitRenderActionFlags *, const AudioTimeStamp *, UInt32, UInt32 frames,
                       AudioBufferList *buffers) {
    auto *speaker = static_cast<Speaker *>(context);
    speaker->read(static_cast<int16_t *>(buffers->mBuffers[0].mData), static_cast<size_t>(frames) * kChannels);
    return noErr;
  }

  void start() {
    AudioComponentDescription description{kAudioUnitType_Output, kAudioUnitSubType_RemoteIO,
                                          kAudioUnitManufacturer_Apple, 0, 0};
    AudioComponent component = AudioComponentFindNext(nullptr, &description);
    if (component == nullptr || AudioComponentInstanceNew(component, &unit_) != noErr) return;
    AudioStreamBasicDescription format{};
    format.mSampleRate = kRate;
    format.mFormatID = kAudioFormatLinearPCM;
    format.mFormatFlags = kAudioFormatFlagIsSignedInteger | kAudioFormatFlagIsPacked;
    format.mChannelsPerFrame = kChannels;
    format.mBitsPerChannel = 16;
    format.mBytesPerFrame = 2 * kChannels;
    format.mFramesPerPacket = 1;
    format.mBytesPerPacket = format.mBytesPerFrame;
    AudioUnitSetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &format, sizeof(format));
    AURenderCallbackStruct callback{&Speaker::pull, this};
    AudioUnitSetProperty(unit_, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &callback,
                         sizeof(callback));
    if (AudioUnitInitialize(unit_) != noErr || AudioOutputUnitStart(unit_) != noErr) {
      AudioComponentInstanceDispose(unit_);
      unit_ = nullptr;
    }
  }

  void stop() {
    if (unit_ == nullptr) return;
    AudioOutputUnitStop(unit_);
    AudioUnitUninitialize(unit_);
    AudioComponentInstanceDispose(unit_);
    unit_ = nullptr;
  }

  AudioComponentInstance unit_ = nullptr;
#elif defined(WEBRTC_ANDROID)
  static aaudio_data_callback_result_t pull(AAudioStream *, void *context, void *data, int32_t frames) {
    static_cast<Speaker *>(context)->read(static_cast<int16_t *>(data), static_cast<size_t>(frames) * kChannels);
    return AAUDIO_CALLBACK_RESULT_CONTINUE;
  }

  void start() {
    AAudioStreamBuilder *builder = nullptr;
    if (AAudio_createStreamBuilder(&builder) != AAUDIO_OK) return;
    AAudioStreamBuilder_setFormat(builder, AAUDIO_FORMAT_PCM_I16);
    AAudioStreamBuilder_setChannelCount(builder, kChannels);
    AAudioStreamBuilder_setSampleRate(builder, kRate);
    AAudioStreamBuilder_setPerformanceMode(builder, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setDataCallback(builder, &Speaker::pull, this);
    if (AAudioStreamBuilder_openStream(builder, &stream_) == AAUDIO_OK && AAudioStream_requestStart(stream_) != AAUDIO_OK) {
      AAudioStream_close(stream_);
      stream_ = nullptr;
    }
    AAudioStreamBuilder_delete(builder);
  }

  void stop() {
    if (stream_ == nullptr) return;
    AAudioStream_requestStop(stream_);
    AAudioStream_close(stream_);
    stream_ = nullptr;
  }

  AAudioStream *stream_ = nullptr;
#else
  void start() {}
  void stop() {}
#endif

  std::mutex lock_;
  std::vector<int16_t> ring_ = std::vector<int16_t>(kCapacity);
  size_t read_ = 0;
  size_t write_ = 0;
  size_t count_ = 0;
  bool primed_ = false;
  std::atomic<bool> open_{false};
  std::atomic<double> level_{0};
};

Speaker &speaker() {
  static Speaker *shared = new Speaker();
  return *shared;
}

class SpeakerRenderer final : public webrtc::TestAudioDeviceModule::Renderer {
 public:
  int SamplingFrequency() const override { return kRate; }
  int NumChannels() const override { return kChannels; }
  bool Render(std::span<const int16_t> data) override {
    speaker().write(data);
    return true;
  }
};

}

webrtc::scoped_refptr<webrtc::AudioDeviceModule> audioDevice(const webrtc::Environment &env) {
  return webrtc::TestAudioDeviceModule::Create(env, nullptr, std::make_unique<SpeakerRenderer>());
}

void setSpeakerOpen(bool isOpen) { speaker().setOpen(isOpen); }

double speakerLevel() { return speaker().level(); }

std::unique_ptr<webrtc::VideoEncoderFactory> videoEncoders() { return webrtc::CreateBuiltinVideoEncoderFactory(); }

std::unique_ptr<webrtc::VideoDecoderFactory> videoDecoders() { return webrtc::CreateBuiltinVideoDecoderFactory(); }

}
