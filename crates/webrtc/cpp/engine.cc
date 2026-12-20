#include "engine.h"

#include <algorithm>
#include <atomic>
#include <cstring>
#include <deque>
#include <memory>
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <optional>
#include <map>
#include <span>
#include <string>
#include <unordered_map>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

#include "api/audio_codecs/builtin_audio_decoder_factory.h"
#include "api/audio_codecs/builtin_audio_encoder_factory.h"
#include "api/create_modular_peer_connection_factory.h"
#include "api/enable_media.h"
#include "api/frame_transformer_interface.h"
#include "api/environment/environment_factory.h"
#include "api/jsep.h"
#include "api/peer_connection_interface.h"
#include "api/dtls_transport_interface.h"
#include "api/dtmf_sender_interface.h"
#include "api/sctp_transport_interface.h"
#include "api/stats/rtc_stats_collector_callback.h"
#include "api/stats/rtc_stats_report.h"
#include "api/units/time_delta.h"
#include "api/video/i420_buffer.h"
#include "api/video/video_broadcaster.h"
#include "libyuv/convert.h"
#include "libyuv/convert_from_argb.h"
#include "nativium.h"
#include "pc/video_track_source.h"
#include "rtc_base/crypto_random.h"
#include "rtc_base/rtc_certificate_generator.h"
#include "rtc_base/ssl_fingerprint.h"
#include "rtc_base/time_utils.h"
#include "nativium_webrtc_abi.h"
#include "p2p/base/basic_packet_socket_factory.h"
#include "p2p/base/ice_transport_internal.h"
#include "p2p/client/basic_port_allocator.h"
#include "rtc_base/network.h"
#include "rtc_base/thread.h"
#include "rtc_base/timestamp_aligner.h"

namespace webrtc {
std::unique_ptr<TransformableAudioFrameInterface> CloneSenderAudioFrame(TransformableAudioFrameInterface *original);
std::unique_ptr<TransformableAudioFrameInterface> CloneReceiverAudioFrame(TransformableAudioFrameInterface *original);
std::unique_ptr<TransformableVideoFrameInterface> CloneSenderVideoFrame(TransformableVideoFrameInterface *original);
}

namespace nativium::webrtc_unit {

namespace {

enum Op : uint32_t {
  kCreatePeer = 1,
  kClosePeer = 2,
  kCreateOffer = 3,
  kCreateAnswer = 4,
  kSetLocal = 5,
  kSetRemote = 6,
  kAddCandidate = 7,
  kCreateChannel = 8,
  kSend = 9,
  kCloseChannel = 10,
  kSetConfiguration = 11,
  kRestartIce = 12,
  kShouldFireNegotiation = 13,
  kChannelInfo = 14,
  kAddTrack = 15,
  kAddTransceiver = 16,
  kRemoveTrack = 17,
  kReplaceTrack = 18,
  kSetDirection = 19,
  kStopTransceiver = 20,
  kTransceivers = 21,
  kSetVolume = 22,
  kOutputLevel = 23,
  kGetStats = 24,
  kCanInsertDtmf = 25,
  kInsertDtmf = 26,
  kGenerateCertificate = 27,
  kCapabilities = 28,
  kSetCodecPreferences = 29,
  kHeaderExtensions = 30,
  kSetHeaderExtensions = 31,
  kSetJitterTarget = 32,
  kCreateTransform = 33,
  kBindTransform = 34,
  kAttachTransform = 35,
  kWriteFrame = 36,
  kCloneFrame = 37,
  kRetainFrame = 38,
  kReadFrame = 39,
  kSetFrameData = 40,
  kKeyFrameRequest = 41,
  kTransferChannel = 42,
  kLivePeers = 43,
};

enum Event : uint32_t {
  kResult = 1,
  kChannelMaxMessage = 2,
  kGatheringState = 3,
  kIceState = 4,
  kConnectionState = 5,
  kNegotiationNeeded = 6,
  kCandidate = 7,
  kCandidateError = 8,
  kDataChannel = 9,
  kChannelState = 10,
  kChannelMessage = 11,
  kChannelBuffered = 12,
  kChannelSendFailed = 13,
  kSctpState = 14,
  kDtlsState = 15,
  kDtmfTone = 16,
  kIceGathering = 17,
  kIceCandidate = 18,
  kIcePair = 19,
  kFrame = 20,
};

class Reader {
 public:
  Reader(const void *data, size_t size) : bytes_(static_cast<const uint8_t *>(data)), size_(size) {}

  double number() {
    if (at_ + 8 > size_) return 0;
    double value = 0;
    std::memcpy(&value, bytes_ + at_, 8);
    at_ += 8;
    return value;
  }

  int integer() { return static_cast<int>(number()); }

  bool flag() { return number() != 0; }

  std::string string() {
    double length = number();
    if (length <= 0) return {};
    size_t count = static_cast<size_t>(length);
    if (at_ + count > size_) count = size_ - at_;
    std::string text(reinterpret_cast<const char *>(bytes_ + at_), count);
    at_ += (static_cast<size_t>(length) + 7) / 8 * 8;
    return text;
  }

 private:
  const uint8_t *bytes_;
  size_t size_;
  size_t at_ = 0;
};

class Writer {
 public:
  Writer &number(double value) {
    size_t at = bytes_.size();
    bytes_.resize(at + 8);
    std::memcpy(bytes_.data() + at, &value, 8);
    return *this;
  }

  Writer &flag(bool value) { return number(value ? 1 : 0); }

  Writer &string(const std::string &text) { return bytes(text.data(), text.size()); }

  Writer &bytes(const void *data, size_t size) {
    number(static_cast<double>(size));
    size_t at = bytes_.size();
    bytes_.resize(at + (size + 7) / 8 * 8, 0);
    if (size > 0) std::memcpy(bytes_.data() + at, data, size);
    return *this;
  }

  Writer &error(const webrtc::RTCError &error) {
    number(static_cast<double>(error.type()));
    number(static_cast<double>(error.error_detail()));
    number(error.sctp_cause_code().has_value() ? *error.sctp_cause_code() : -1);
    return string(error.message());
  }

  std::vector<uint8_t> take() { return std::move(bytes_); }

  size_t copy(void *out, size_t size) const {
    if (bytes_.size() <= size && !bytes_.empty()) std::memcpy(out, bytes_.data(), bytes_.size());
    return bytes_.size();
  }

 private:
  std::vector<uint8_t> bytes_;
};

const char *signalingName(webrtc::PeerConnectionInterface::SignalingState state) {
  using S = webrtc::PeerConnectionInterface::SignalingState;
  switch (state) {
    case S::kStable: return "stable";
    case S::kHaveLocalOffer: return "have-local-offer";
    case S::kHaveLocalPrAnswer: return "have-local-pranswer";
    case S::kHaveRemoteOffer: return "have-remote-offer";
    case S::kHaveRemotePrAnswer: return "have-remote-pranswer";
    case S::kClosed: return "closed";
  }
  return "closed";
}

const char *gatheringName(webrtc::PeerConnectionInterface::IceGatheringState state) {
  using S = webrtc::PeerConnectionInterface::IceGatheringState;
  switch (state) {
    case S::kIceGatheringNew: return "new";
    case S::kIceGatheringGathering: return "gathering";
    case S::kIceGatheringComplete: return "complete";
  }
  return "new";
}

const char *iceName(webrtc::IceTransportState state) {
  using S = webrtc::IceTransportState;
  switch (state) {
    case S::kNew: return "new";
    case S::kChecking: return "checking";
    case S::kConnected: return "connected";
    case S::kCompleted: return "completed";
    case S::kFailed: return "failed";
    case S::kDisconnected: return "disconnected";
    case S::kClosed: return "closed";
  }
  return "new";
}

const char *iceGatheringName(webrtc::IceGatheringState state) {
  switch (state) {
    case webrtc::kIceGatheringNew: return "new";
    case webrtc::kIceGatheringGathering: return "gathering";
    case webrtc::kIceGatheringComplete: return "complete";
  }
  return "new";
}

const char *connectionName(webrtc::PeerConnectionInterface::PeerConnectionState state) {
  using S = webrtc::PeerConnectionInterface::PeerConnectionState;
  switch (state) {
    case S::kNew: return "new";
    case S::kConnecting: return "connecting";
    case S::kConnected: return "connected";
    case S::kDisconnected: return "disconnected";
    case S::kFailed: return "failed";
    case S::kClosed: return "closed";
  }
  return "new";
}

const char *channelName(webrtc::DataChannelInterface::DataState state) {
  switch (state) {
    case webrtc::DataChannelInterface::kConnecting: return "connecting";
    case webrtc::DataChannelInterface::kOpen: return "open";
    case webrtc::DataChannelInterface::kClosing: return "closing";
    case webrtc::DataChannelInterface::kClosed: return "closed";
  }
  return "closed";
}

const char *sctpName(webrtc::SctpTransportState state) {
  switch (state) {
    case webrtc::SctpTransportState::kNew:
    case webrtc::SctpTransportState::kConnecting: return "connecting";
    case webrtc::SctpTransportState::kConnected: return "connected";
    case webrtc::SctpTransportState::kClosed:
    case webrtc::SctpTransportState::kNumValues: return "closed";
  }
  return "closed";
}

const char *dtlsName(webrtc::DtlsTransportState state) {
  switch (state) {
    case webrtc::DtlsTransportState::kNew: return "new";
    case webrtc::DtlsTransportState::kConnecting: return "connecting";
    case webrtc::DtlsTransportState::kConnected: return "connected";
    case webrtc::DtlsTransportState::kClosed: return "closed";
    case webrtc::DtlsTransportState::kFailed:
    case webrtc::DtlsTransportState::kNumValues: return "failed";
  }
  return "failed";
}

const char *sdpName(webrtc::SdpType type) {
  switch (type) {
    case webrtc::SdpType::kOffer: return "offer";
    case webrtc::SdpType::kPrAnswer: return "pranswer";
    case webrtc::SdpType::kAnswer: return "answer";
    case webrtc::SdpType::kRollback: return "rollback";
  }
  return "offer";
}

class Queue {
 public:
  Queue(SnWebRTCWake wake, void *context) : wake_(wake), context_(context) {}

  void push(Writer &writer) {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      events_.push_back(writer.take());
    }
    if (wake_ != nullptr) wake_(context_);
  }

  size_t poll(void *out, size_t size) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (events_.empty()) return 0;
    const std::vector<uint8_t> &event = events_.front();
    size_t length = event.size();
    if (length > size) return length;
    std::memcpy(out, event.data(), length);
    events_.pop_front();
    return length;
  }

 private:
  std::mutex mutex_;
  std::deque<std::vector<uint8_t>> events_;
  SnWebRTCWake wake_;
  void *context_;
};

std::atomic<uint32_t> nextHandle{1};

std::mutex queuesMutex;
std::unordered_map<uint32_t, std::shared_ptr<Queue>> queues;

std::shared_ptr<Queue> queue(uint32_t channel) {
  std::lock_guard<std::mutex> lock(queuesMutex);
  auto found = queues.find(channel);
  return found == queues.end() ? nullptr : found->second;
}

uint32_t attach(SnWebRTCWake wake, void *context) {
  uint32_t channel = nextHandle++;
  std::lock_guard<std::mutex> lock(queuesMutex);
  queues[channel] = std::make_shared<Queue>(wake, context);
  return channel;
}

void releaseRuntime(uint32_t runtime);

void detach(uint32_t channel) {
  {
    std::lock_guard<std::mutex> lock(queuesMutex);
    queues.erase(channel);
  }
  releaseRuntime(channel);
}

void post(uint32_t channel, Writer &writer) {
  if (std::shared_ptr<Queue> found = queue(channel)) found->push(writer);
}

std::atomic<const SnMediaTracks *> hostTracks{nullptr};

constexpr uint32_t kHostVideo = 1;
constexpr uint32_t kFormatI420 = 0;
constexpr uint32_t kFormatNV12 = 1;
constexpr uint32_t kFormatBGRA = 2;

webrtc::scoped_refptr<webrtc::I420Buffer> toI420(const SnVideoFrame &frame) {
  int width = static_cast<int>(frame.width);
  int height = static_cast<int>(frame.height);
  if (width <= 0 || height <= 0) return nullptr;
  if (frame.planes[0] == nullptr) {
    webrtc::scoped_refptr<webrtc::I420Buffer> black = webrtc::I420Buffer::Create(width, height);
    webrtc::I420Buffer::SetBlack(black.get());
    return black;
  }
  if (frame.format == kFormatI420)
    return webrtc::I420Buffer::Copy(width, height, frame.planes[0], frame.strides[0], frame.planes[1],
                                    frame.strides[1], frame.planes[2], frame.strides[2]);
  webrtc::scoped_refptr<webrtc::I420Buffer> buffer = webrtc::I420Buffer::Create(width, height);
  if (frame.format == kFormatNV12 && frame.planes[1] != nullptr)
    libyuv::NV12ToI420(frame.planes[0], frame.strides[0], frame.planes[1], frame.strides[1], buffer->MutableDataY(),
                       buffer->StrideY(), buffer->MutableDataU(), buffer->StrideU(), buffer->MutableDataV(),
                       buffer->StrideV(), width, height);
  else if (frame.format == kFormatBGRA)
    libyuv::ARGBToI420(frame.planes[0], frame.strides[0], buffer->MutableDataY(), buffer->StrideY(),
                       buffer->MutableDataU(), buffer->StrideU(), buffer->MutableDataV(), buffer->StrideV(), width,
                       height);
  else
    webrtc::I420Buffer::SetBlack(buffer.get());
  return buffer;
}

webrtc::VideoRotation toRotation(uint32_t degrees) {
  switch (degrees) {
    case 90: return webrtc::kVideoRotation_90;
    case 180: return webrtc::kVideoRotation_180;
    case 270: return webrtc::kVideoRotation_270;
    default: return webrtc::kVideoRotation_0;
  }
}

class HostVideoSource : public webrtc::VideoTrackSource {
 public:
  HostVideoSource() : webrtc::VideoTrackSource(false) {}

  void deliver(const SnVideoFrame &frame) {
    webrtc::scoped_refptr<webrtc::I420Buffer> buffer = toI420(frame);
    if (buffer == nullptr) return;
    int64_t now = webrtc::TimeMicros();
    int64_t timestamp = 0;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      timestamp = aligner_.TranslateTimestamp(frame.timestamp_us != 0 ? frame.timestamp_us : now, now);
    }
    broadcaster_.OnFrame(webrtc::VideoFrame::Builder()
                             .set_video_frame_buffer(buffer)
                             .set_rotation(toRotation(frame.rotation))
                             .set_timestamp_us(timestamp)
                             .build());
  }

 protected:
  webrtc::VideoSourceInterface<webrtc::VideoFrame> *source() override { return &broadcaster_; }

 private:
  webrtc::VideoBroadcaster broadcaster_;
  std::mutex mutex_;
  webrtc::TimestampAligner aligner_;
};

class HostAudioSource : public webrtc::Notifier<webrtc::AudioSourceInterface> {
 public:
  SourceState state() const override { return kLive; }

  bool remote() const override { return false; }

  void AddSink(webrtc::AudioTrackSinkInterface *sink) override {
    std::lock_guard<std::mutex> lock(mutex_);
    sinks_.push_back(sink);
  }

  void RemoveSink(webrtc::AudioTrackSinkInterface *sink) override {
    std::lock_guard<std::mutex> lock(mutex_);
    std::erase(sinks_, sink);
  }

  void deliver(const SnAudioFrame &frame) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (frame.channels == 0 || frame.sample_rate < 100) return;
    if (frame.channels != channels_ || frame.sample_rate != rate_) {
      pending_.clear();
      channels_ = frame.channels;
      rate_ = frame.sample_rate;
    }
    int64_t start = webrtc::TimeMillis() - static_cast<int64_t>((pending_.size() / channels_) * 1000 / rate_);
    pending_.insert(pending_.end(), frame.samples, frame.samples + static_cast<size_t>(frame.frames) * frame.channels);
    size_t chunk = static_cast<size_t>(rate_ / 100) * channels_;
    size_t at = 0;
    for (; at + chunk <= pending_.size(); at += chunk) {
      int64_t when = start + static_cast<int64_t>((at / channels_) * 1000 / rate_);
      for (webrtc::AudioTrackSinkInterface *sink : sinks_)
        sink->OnData(pending_.data() + at, 16, static_cast<int>(rate_), channels_, rate_ / 100, when);
    }
    pending_.erase(pending_.begin(), pending_.begin() + static_cast<std::ptrdiff_t>(at));
  }

 private:
  std::mutex mutex_;
  std::vector<webrtc::AudioTrackSinkInterface *> sinks_;
  std::vector<int16_t> pending_;
  uint32_t channels_ = 0;
  uint32_t rate_ = 0;
};

struct Outgoing {
  uint32_t hostTrack = 0;
  uint32_t sink = 0;
  webrtc::scoped_refptr<HostVideoSource> video;
  webrtc::scoped_refptr<HostAudioSource> audio;
  webrtc::scoped_refptr<webrtc::MediaStreamTrackInterface> track;

  ~Outgoing() {
    const SnMediaTracks *table = hostTracks.load();
    if (table != nullptr && sink != 0) table->track_remove_sink(hostTrack, sink);
  }
};

void outgoingVideo(void *context, const SnVideoFrame *frame) { static_cast<HostVideoSource *>(context)->deliver(*frame); }

void outgoingAudio(void *context, const SnAudioFrame *frame) { static_cast<HostAudioSource *>(context)->deliver(*frame); }

void releaseVideo(void *context) { static_cast<HostVideoSource *>(context)->Release(); }

void releaseAudio(void *context) { static_cast<HostAudioSource *>(context)->Release(); }

class IncomingVideo final : public webrtc::VideoSinkInterface<webrtc::VideoFrame> {
 public:
  explicit IncomingVideo(uint32_t source) : source_(source) {}

  void OnFrame(const webrtc::VideoFrame &frame) override {
    const SnMediaTracks *table = hostTracks.load();
    if (table == nullptr) return;
    webrtc::scoped_refptr<webrtc::I420BufferInterface> buffer = frame.video_frame_buffer()->ToI420();
    if (buffer == nullptr) return;
    if (!isLive_.exchange(true)) {
      SnTrackSettings settings{static_cast<uint32_t>(frame.width()), static_cast<uint32_t>(frame.height()), 0, 0, 0};
      table->source_set_settings(source_, settings);
      table->source_set_muted(source_, false);
    }
    SnVideoFrame out{};
    out.format = kFormatI420;
    out.width = static_cast<uint32_t>(buffer->width());
    out.height = static_cast<uint32_t>(buffer->height());
    out.rotation = static_cast<uint32_t>(frame.rotation());
    out.timestamp_us = frame.timestamp_us();
    out.planes[0] = buffer->DataY();
    out.planes[1] = buffer->DataU();
    out.planes[2] = buffer->DataV();
    out.strides[0] = buffer->StrideY();
    out.strides[1] = buffer->StrideU();
    out.strides[2] = buffer->StrideV();
    table->source_push_video(source_, &out);
  }

 private:
  uint32_t source_;
  std::atomic<bool> isLive_{false};
};

class IncomingAudio final : public webrtc::AudioTrackSinkInterface {
 public:
  explicit IncomingAudio(uint32_t source) : source_(source) {}

  void OnData(const void *data, int bits, int rate, size_t channels, size_t frames) override {
    const SnMediaTracks *table = hostTracks.load();
    if (table == nullptr || bits != 16) return;
    if (!isLive_.exchange(true)) table->source_set_muted(source_, false);
    SnAudioFrame out{static_cast<const int16_t *>(data), static_cast<uint32_t>(frames), static_cast<uint32_t>(channels),
                     static_cast<uint32_t>(rate), webrtc::TimeMicros()};
    table->source_push_audio(source_, &out);
  }

 private:
  uint32_t source_;
  std::atomic<bool> isLive_{false};
};

class ChannelObserver final : public webrtc::DataChannelObserver {
 public:
  ChannelObserver(uint32_t id, webrtc::DataChannelInterface *channel, uint32_t runtime)
      : id_(id), channel_(channel), runtime_(runtime) {}

  uint32_t runtime() const { return runtime_.load(); }

  void move(uint32_t runtime) {
    std::lock_guard<std::mutex> lock(mutex_);
    runtime_.store(runtime);
    if (runtime == 0) return;
    for (Writer &writer : held_) post(runtime, writer);
    held_.clear();
  }

  void OnStateChange() override {
    Writer writer;
    writer.number(kChannelState).number(id_).string(channelName(channel_->state()));
    writer.number(channel_->id());
    writer.error(channel_->error());
    emit(writer);
  }

  void OnMessage(const webrtc::DataBuffer &buffer) override {
    Writer writer;
    writer.number(kChannelMessage).number(id_).flag(buffer.binary).bytes(buffer.data.cdata(), buffer.size());
    emit(writer);
  }

  void OnBufferedAmountChange(uint64_t sent) override {
    Writer writer;
    writer.number(kChannelBuffered).number(id_).number(static_cast<double>(sent));
    emit(writer);
  }

  void OnMaxMessageSize(int size) override {
    Writer writer;
    writer.number(kChannelMaxMessage).number(id_).number(size);
    emit(writer);
  }

  bool IsOkToCallOnTheNetworkThread() override { return true; }

 private:
  void emit(Writer &writer) {
    std::lock_guard<std::mutex> lock(mutex_);
    uint32_t runtime = runtime_.load();
    if (runtime == 0)
      held_.push_back(writer);
    else
      post(runtime, writer);
  }

  uint32_t id_;
  webrtc::DataChannelInterface *channel_;
  std::atomic<uint32_t> runtime_;
  std::mutex mutex_;
  std::vector<Writer> held_;
};

struct Channel {
  uint32_t id;
  webrtc::scoped_refptr<webrtc::DataChannelInterface> channel;
  std::unique_ptr<ChannelObserver> observer;

  ~Channel() {
    if (channel != nullptr) channel->UnregisterObserver();
  }
};

class TransportObserver final : public webrtc::SctpTransportObserverInterface {
 public:
  TransportObserver(uint32_t peer, uint32_t runtime) : peer_(peer), runtime_(runtime) {}

  void OnStateChange(webrtc::SctpTransportInformation info) override {
    Writer writer;
    writer.number(kSctpState).number(peer_).string(sctpName(info.state()));
    writer.number(info.MaxMessageSize().value_or(-1)).number(info.MaxChannels().value_or(-1));
    post(runtime_, writer);
  }

 private:
  uint32_t peer_;
  uint32_t runtime_;
};

std::atomic<uint64_t> sequence{0};

void writeCertificates(Writer &writer, const webrtc::DtlsTransportInformation &info) {
  const webrtc::SSLCertChain *chain = info.remote_ssl_certificates();
  size_t count = chain != nullptr ? chain->GetSize() : 0;
  writer.number(static_cast<double>(count));
  for (size_t i = 0; i < count; i++) {
    webrtc::Buffer der;
    chain->Get(i).ToDER(&der);
    writer.bytes(der.data(), der.size());
  }
}

void writeCandidate(Writer &writer, const webrtc::Candidate &candidate) {
  writer.string(candidate.ToCandidateAttribute(true)).string(candidate.username()).string(candidate.url());
}

void writePair(Writer &writer, const webrtc::IceTransportInternal *ice) {
  std::optional<const webrtc::CandidatePair> pair = ice != nullptr ? ice->GetSelectedCandidatePair() : std::nullopt;
  writer.flag(pair.has_value());
  if (!pair.has_value()) return;
  writeCandidate(writer, pair->local_candidate());
  writeCandidate(writer, pair->remote_candidate());
}

class DtlsObserver final : public webrtc::DtlsTransportObserverInterface {
 public:
  DtlsObserver(uint32_t peer, uint32_t id, uint32_t runtime) : peer_(peer), id_(id), runtime_(runtime) {}

  void OnStateChange(webrtc::DtlsTransportInformation info) override {
    Writer writer;
    writer.number(kDtlsState).number(peer_).number(id_).number(static_cast<double>(++sequence));
    writer.string(dtlsName(info.state()));
    writeCertificates(writer, info);
    post(runtime_, writer);
  }

  void OnError(webrtc::RTCError) override {}

 private:
  uint32_t peer_;
  uint32_t id_;
  uint32_t runtime_;
};

struct IceWatch {
  uint32_t peer = 0;
  uint32_t id = 0;
  uint32_t runtime = 0;
  std::vector<webrtc::Candidate> candidates;

  Writer event(Event kind) const {
    Writer writer;
    writer.number(kind).number(peer).number(id).number(static_cast<double>(++sequence));
    return writer;
  }
};

void watchIce(const std::shared_ptr<IceWatch> &watch, webrtc::IceTransportInternal *ice) {
  ice->AddGatheringStateCallback(watch.get(), [watch](webrtc::IceTransportInternal *transport) {
    Writer writer = watch->event(kIceGathering);
    writer.string(iceGatheringName(transport->gathering_state()));
    post(watch->runtime, writer);
  });
  ice->SubscribeCandidateGathered(watch.get(),
                                  [watch](webrtc::IceTransportInternal *, const webrtc::Candidate &candidate) {
                                    watch->candidates.push_back(candidate);
                                    Writer writer = watch->event(kIceCandidate);
                                    writeCandidate(writer, candidate);
                                    post(watch->runtime, writer);
                                  });
  ice->SubscribeIceTransportStateChanged(watch.get(), [watch](webrtc::IceTransportInternal *transport) {
    Writer writer = watch->event(kIceState);
    writer.string(iceName(transport->GetIceTransportState()));
    post(watch->runtime, writer);
  });
  ice->SubscribeNetworkRouteChanged(watch.get(), [watch, ice](std::optional<webrtc::NetworkRoute>) {
    if (!ice->GetSelectedCandidatePair().has_value()) return;
    Writer writer = watch->event(kIcePair);
    writePair(writer, ice);
    post(watch->runtime, writer);
  });
}

struct DtlsEntry {
  uint32_t id = 0;
  webrtc::scoped_refptr<webrtc::DtlsTransportInterface> transport;
  std::unique_ptr<DtlsObserver> observer;
};

struct IceEntry {
  webrtc::scoped_refptr<webrtc::IceTransportInterface> transport;
  std::shared_ptr<IceWatch> watch;
};

class Engine;
Engine &engine();

void writeDescription(Writer &writer, const webrtc::SessionDescriptionInterface *description) {
  if (description == nullptr) {
    writer.flag(false);
    return;
  }
  std::string sdp;
  description->ToString(&sdp);
  writer.flag(true).string(sdpName(description->GetType())).string(sdp);
}

void writeDescriptions(Writer &writer, webrtc::PeerConnectionInterface &pc) {
  writeDescription(writer, pc.pending_local_description());
  writeDescription(writer, pc.current_local_description());
  writeDescription(writer, pc.pending_remote_description());
  writeDescription(writer, pc.current_remote_description());
}

struct Peer;

class PeerObserver final : public webrtc::PeerConnectionObserver {
 public:
  PeerObserver(uint32_t id, uint32_t runtime) : id_(id), runtime_(runtime) {}

  void attach(Peer *peer, webrtc::PeerConnectionInterface *pc) {
    peer_ = peer;
    pc_ = pc;
  }

  void OnSignalingChange(webrtc::PeerConnectionInterface::SignalingState) override {}

  void OnDataChannel(webrtc::scoped_refptr<webrtc::DataChannelInterface> channel) override;

  void OnNegotiationNeededEvent(uint32_t event) override {
    Writer writer;
    writer.number(kNegotiationNeeded).number(id_).number(event);
    post(runtime_, writer);
  }

  void OnConnectionChange(webrtc::PeerConnectionInterface::PeerConnectionState state) override;

  void OnIceGatheringChange(webrtc::PeerConnectionInterface::IceGatheringState state) override {
    Writer writer;
    writer.number(kGatheringState).number(id_).string(gatheringName(state));
    post(runtime_, writer);
  }

  void OnIceCandidate(const webrtc::IceCandidate *candidate) override {
    Writer writer;
    writer.number(kCandidate).number(id_).string(candidate->ToString()).string(candidate->sdp_mid());
    writer.number(candidate->sdp_mline_index()).string(candidate->candidate().username());
    writer.string(candidate->server_url());
    writeDescriptions(writer, *pc_);
    post(runtime_, writer);
  }

  void OnIceCandidateError(const std::string &address, int port, const std::string &url, int code,
                           const std::string &text) override {
    Writer writer;
    writer.number(kCandidateError).number(id_).string(address).number(port).string(url).number(code).string(text);
    post(runtime_, writer);
  }

 private:
  uint32_t id_;
  uint32_t runtime_;
  Peer *peer_ = nullptr;
  webrtc::PeerConnectionInterface *pc_ = nullptr;
};

struct Transceiver;

std::atomic<int> livePeers{0};

struct Peer {
  Peer() { ++livePeers; }
  uint32_t id;
  uint32_t runtime = 0;
  std::recursive_mutex lock;
  std::vector<std::shared_ptr<Transceiver>> transceivers;
  std::unique_ptr<PeerObserver> observer;
  webrtc::scoped_refptr<webrtc::PeerConnectionInterface> pc;
  webrtc::scoped_refptr<webrtc::SctpTransportInterface> sctp;
  std::unique_ptr<TransportObserver> sctpObserver;
  uint32_t sctpId = 0;
  std::mutex transportsLock;
  std::vector<std::unique_ptr<DtlsEntry>> dtls;
  std::vector<IceEntry> ice;

  ~Peer();
};

struct ClosedPeer {
  uint32_t runtime = 0;
  webrtc::scoped_refptr<const webrtc::RTCStatsReport> report;
};

class Engine {
 public:
  Engine() {
    network_ = webrtc::Thread::CreateWithSocketServer();
    network_->SetName("nativium-webrtc-network", nullptr);
    network_->Start();
    signaling_ = webrtc::Thread::Create();
    signaling_->SetName("nativium-webrtc-signaling", nullptr);
    signaling_->Start();
    env_.emplace(webrtc::CreateEnvironment());
    network_->BlockingCall([this] {
      networkManager_ = std::make_unique<webrtc::BasicNetworkManager>(*env_, network_->socketserver());
      socketFactory_ = std::make_unique<webrtc::BasicPacketSocketFactory>(network_->socketserver());
      networkManager_->StartUpdating();
    });
    webrtc::PeerConnectionFactoryDependencies deps;
    deps.network_thread = network_.get();
    deps.signaling_thread = signaling_.get();
    deps.env = *env_;
    deps.adm = network_->BlockingCall([this] { return audioDevice(*env_); });
    deps.audio_encoder_factory = webrtc::CreateBuiltinAudioEncoderFactory();
    deps.audio_decoder_factory = webrtc::CreateBuiltinAudioDecoderFactory();
    deps.video_encoder_factory = videoEncoders();
    deps.video_decoder_factory = videoDecoders();
    webrtc::EnableMedia(deps);
    factory_ = webrtc::CreateModularPeerConnectionFactory(std::move(deps));
  }

  bool isReady() const { return factory_ != nullptr; }

  uint32_t add(std::shared_ptr<Peer> peer) {
    std::lock_guard<std::mutex> lock(mutex_);
    peers_[peer->id] = peer;
    return peer->id;
  }

  uint32_t add(std::shared_ptr<Channel> channel) {
    std::lock_guard<std::mutex> lock(mutex_);
    channels_[channel->id] = channel;
    return channel->id;
  }

  std::shared_ptr<Peer> peer(uint32_t id) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto found = peers_.find(id);
    return found == peers_.end() ? nullptr : found->second;
  }

  std::shared_ptr<Channel> channel(uint32_t id) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto found = channels_.find(id);
    return found == channels_.end() ? nullptr : found->second;
  }

  void release(uint32_t id) {
    std::shared_ptr<Peer> peer;
    std::shared_ptr<Channel> channel;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      auto foundPeer = peers_.find(id);
      if (foundPeer != peers_.end()) {
        peer = std::move(foundPeer->second);
        peers_.erase(foundPeer);
      }
      auto foundChannel = channels_.find(id);
      if (foundChannel != channels_.end()) {
        channel = std::move(foundChannel->second);
        channels_.erase(foundChannel);
      }
      certificates_.erase(id);
      closed_.erase(id);
    }
  }

  void close(uint32_t id, ClosedPeer closed) {
    release(id);
    std::lock_guard<std::mutex> lock(mutex_);
    closed_[id] = std::move(closed);
  }

  void releaseRuntime(uint32_t runtime) {
    std::vector<std::shared_ptr<Peer>> peers;
    std::vector<std::shared_ptr<Channel>> channels;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      std::erase_if(peers_, [&](auto &entry) {
        if (entry.second->runtime != runtime) return false;
        peers.push_back(std::move(entry.second));
        return true;
      });
      std::erase_if(channels_, [&](auto &entry) {
        if (entry.second->observer->runtime() != runtime) return false;
        channels.push_back(std::move(entry.second));
        return true;
      });
      std::erase_if(closed_, [&](const auto &entry) { return entry.second.runtime == runtime; });
    }
    channels.clear();
    for (const std::shared_ptr<Peer> &peer : peers) peer->pc->Close();
  }

  std::optional<ClosedPeer> closedPeer(uint32_t id) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto found = closed_.find(id);
    if (found == closed_.end()) return std::nullopt;
    return found->second;
  }

  uint32_t addCertificate(webrtc::scoped_refptr<webrtc::RTCCertificate> certificate) {
    uint32_t id = nextHandle++;
    std::lock_guard<std::mutex> lock(mutex_);
    certificates_[id] = std::move(certificate);
    return id;
  }

  webrtc::scoped_refptr<webrtc::RTCCertificate> certificate(uint32_t id) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto found = certificates_.find(id);
    return found == certificates_.end() ? nullptr : found->second;
  }

  std::unique_ptr<webrtc::PortAllocator> allocator(bool isEnumerating) {
    auto allocator = std::make_unique<webrtc::BasicPortAllocator>(*env_, networkManager_.get(), socketFactory_.get());
    allocator->set_flags(isEnumerating ? 0 : webrtc::PORTALLOCATOR_DISABLE_ADAPTER_ENUMERATION);
    allocator->set_allow_tcp_listen(false);
    return allocator;
  }

  webrtc::PeerConnectionFactoryInterface *factory() { return factory_.get(); }

  webrtc::Thread *signaling() { return signaling_.get(); }

  webrtc::Thread *network() { return network_.get(); }

 private:
  std::unique_ptr<webrtc::Thread> network_;
  std::unique_ptr<webrtc::Thread> signaling_;
  std::optional<webrtc::Environment> env_;
  std::unique_ptr<webrtc::BasicNetworkManager> networkManager_;
  std::unique_ptr<webrtc::BasicPacketSocketFactory> socketFactory_;
  webrtc::scoped_refptr<webrtc::PeerConnectionFactoryInterface> factory_;
  std::mutex mutex_;
  std::unordered_map<uint32_t, std::shared_ptr<Peer>> peers_;
  std::unordered_map<uint32_t, std::shared_ptr<Channel>> channels_;
  std::unordered_map<uint32_t, webrtc::scoped_refptr<webrtc::RTCCertificate>> certificates_;
  std::unordered_map<uint32_t, ClosedPeer> closed_;
};

Engine *instance = nullptr;

Peer::~Peer() {
  --livePeers;
  if (sctp != nullptr || !dtls.empty())
    instance->network()->BlockingCall([this] {
      if (sctp != nullptr) sctp->UnregisterObserver();
      for (const std::unique_ptr<DtlsEntry> &entry : dtls) entry->transport->UnregisterObserver();
    });
  if (pc != nullptr) pc->Close();
  pc = nullptr;
}

Engine &engine() { return *instance; }

void writeChannel(Writer &writer, const Channel &entry) {
  const webrtc::DataChannelInterface &channel = *entry.channel;
  writer.number(entry.id).string(channel.label()).string(channel.protocol()).number(channel.id());
  writer.flag(channel.ordered());
  writer.number(channel.maxPacketLifeTime().value_or(-1)).number(channel.maxRetransmitsOpt().value_or(-1));
  writer.flag(channel.negotiated()).number(channel.priority().value()).string(channelName(channel.state()));
}

std::shared_ptr<Channel> wrap(webrtc::scoped_refptr<webrtc::DataChannelInterface> channel, uint32_t runtime) {
  auto entry = std::make_shared<Channel>();
  entry->id = nextHandle++;
  entry->channel = std::move(channel);
  entry->observer = std::make_unique<ChannelObserver>(entry->id, entry->channel.get(), runtime);
  engine().add(entry);
  entry->channel->RegisterObserver(entry->observer.get());
  if (entry->channel->state() != webrtc::DataChannelInterface::kConnecting) entry->observer->OnStateChange();
  return entry;
}

void PeerObserver::OnDataChannel(webrtc::scoped_refptr<webrtc::DataChannelInterface> channel) {
  std::shared_ptr<Channel> entry = wrap(std::move(channel), runtime_);
  Writer writer;
  writer.number(kDataChannel).number(id_);
  writeChannel(writer, *entry);
  post(runtime_, writer);
}

void writeDtls(Writer &writer, Peer &peer, const webrtc::scoped_refptr<webrtc::DtlsTransportInterface> &transport) {
  if (transport == nullptr) {
    writer.number(0);
    return;
  }
  std::lock_guard<std::recursive_mutex> guard(peer.lock);
  webrtc::scoped_refptr<webrtc::IceTransportInterface> ice = transport->ice_transport();
  DtlsEntry *entry = nullptr;
  std::shared_ptr<IceWatch> watch;
  bool isNew = false;
  bool isNewIce = false;
  {
    std::lock_guard<std::mutex> transports(peer.transportsLock);
    for (const std::unique_ptr<DtlsEntry> &known : peer.dtls)
      if (known->transport == transport) entry = known.get();
    isNew = entry == nullptr;
    if (isNew) {
      auto created = std::make_unique<DtlsEntry>();
      created->id = nextHandle++;
      created->transport = transport;
      created->observer = std::make_unique<DtlsObserver>(peer.id, created->id, peer.runtime);
      entry = created.get();
      peer.dtls.push_back(std::move(created));
    }
    for (const IceEntry &known : peer.ice)
      if (known.transport == ice) watch = known.watch;
    isNewIce = watch == nullptr;
    if (isNewIce) {
      watch = std::make_shared<IceWatch>();
      watch->peer = peer.id;
      watch->id = nextHandle++;
      watch->runtime = peer.runtime;
      peer.ice.push_back(IceEntry{ice, watch});
    }
  }
  engine().network()->BlockingCall([&] {
    if (isNew) transport->RegisterObserver(entry->observer.get());
    webrtc::IceTransportInternal *internal = ice != nullptr ? ice->internal() : nullptr;
    if (isNewIce && internal != nullptr) watchIce(watch, internal);
    webrtc::DtlsTransportInformation info = transport->Information();
    writer.number(entry->id).number(static_cast<double>(sequence.load())).string(dtlsName(info.state()));
    writeCertificates(writer, info);
    writer.number(watch->id);
    writer.string(internal != nullptr ? iceName(internal->GetIceTransportState()) : "new");
    writer.string(internal != nullptr ? iceGatheringName(internal->gathering_state()) : "new");
    writer.number(static_cast<double>(watch->candidates.size()));
    for (const webrtc::Candidate &candidate : watch->candidates) writeCandidate(writer, candidate);
    writePair(writer, internal);
  });
}

void writeTransportStates(Writer &writer, Peer &peer) {
  std::vector<std::pair<uint32_t, webrtc::scoped_refptr<webrtc::DtlsTransportInterface>>> dtls;
  std::vector<std::pair<uint32_t, webrtc::scoped_refptr<webrtc::IceTransportInterface>>> ice;
  {
    std::lock_guard<std::mutex> transports(peer.transportsLock);
    for (const std::unique_ptr<DtlsEntry> &entry : peer.dtls) dtls.emplace_back(entry->id, entry->transport);
    for (const IceEntry &entry : peer.ice) ice.emplace_back(entry.watch->id, entry.transport);
  }
  engine().network()->BlockingCall([&] {
    writer.number(static_cast<double>(sequence.load()));
    writer.number(static_cast<double>(dtls.size()));
    for (const auto &[id, transport] : dtls) {
      webrtc::DtlsTransportInformation info = transport->Information();
      writer.number(id).string(dtlsName(info.state()));
      writeCertificates(writer, info);
    }
    std::vector<std::pair<uint32_t, webrtc::IceTransportInternal *>> live;
    for (const auto &[id, transport] : ice)
      if (webrtc::IceTransportInternal *internal = transport != nullptr ? transport->internal() : nullptr)
        live.emplace_back(id, internal);
    writer.number(static_cast<double>(live.size()));
    for (const auto &[id, internal] : live) writer.number(id).string(iceName(internal->GetIceTransportState()));
  });
}

void PeerObserver::OnConnectionChange(webrtc::PeerConnectionInterface::PeerConnectionState state) {
  Writer writer;
  writer.number(kConnectionState).number(id_).string(connectionName(state));
  if (state == webrtc::PeerConnectionInterface::PeerConnectionState::kClosed)
    writer.number(0).number(0).number(0);
  else
    writeTransportStates(writer, *peer_);
  post(runtime_, writer);
}

void writeTransports(Writer &writer, Peer &peer) {
  webrtc::scoped_refptr<webrtc::SctpTransportInterface> sctp = peer.pc->GetSctpTransport();
  if (sctp == nullptr) {
    writer.flag(false);
    return;
  }
  if (peer.sctp != sctp) {
    if (peer.sctp != nullptr) engine().network()->BlockingCall([&] { peer.sctp->UnregisterObserver(); });
    peer.sctp = sctp;
    peer.sctpId = nextHandle++;
    peer.sctpObserver = std::make_unique<TransportObserver>(peer.id, peer.runtime);
    engine().network()->BlockingCall([&] { peer.sctp->RegisterObserver(peer.sctpObserver.get()); });
  }
  webrtc::SctpTransportInformation info = sctp->Information();
  writer.flag(true).number(peer.sctpId).string(sctpName(info.state()));
  writer.number(info.MaxMessageSize().value_or(-1)).number(info.MaxChannels().value_or(-1));
  writeDtls(writer, peer, info.dtls_transport());
}

size_t fail(Writer &writer, const webrtc::RTCError &error, void *out, size_t size);

std::unique_ptr<Outgoing> outgoing(uint32_t hostTrack) {
  const SnMediaTracks *table = hostTracks.load();
  if (table == nullptr || hostTrack == 0) return nullptr;
  auto entry = std::make_unique<Outgoing>();
  entry->hostTrack = hostTrack;
  std::string id = webrtc::CreateRandomUuid();
  SnTrackSink sink{};
  if (table->track_kind(hostTrack) == kHostVideo) {
    entry->video = webrtc::make_ref_counted<HostVideoSource>();
    entry->track = engine().factory()->CreateVideoTrack(entry->video, id);
    entry->video->AddRef();
    sink = SnTrackSink{entry->video.get(), &outgoingVideo, nullptr, nullptr, &releaseVideo};
  } else {
    entry->audio = webrtc::make_ref_counted<HostAudioSource>();
    entry->track = engine().factory()->CreateAudioTrack(id, entry->audio.get());
    entry->audio->AddRef();
    sink = SnTrackSink{entry->audio.get(), nullptr, &outgoingAudio, nullptr, &releaseAudio};
  }
  entry->sink = table->track_add_sink(hostTrack, sink);
  return entry;
}

std::atomic<int> audible{0};

class DtmfObserver : public webrtc::DtmfSenderObserverInterface {
 public:
  DtmfObserver(uint32_t peer, uint32_t transceiver, uint32_t runtime)
      : peer_(peer), transceiver_(transceiver), runtime_(runtime) {}
  ~DtmfObserver() override = default;

  void OnToneChange(const std::string &tone, const std::string &) override {
    Writer writer;
    writer.number(kDtmfTone).number(peer_).number(transceiver_).string(tone);
    post(runtime_, writer);
  }

 private:
  uint32_t peer_;
  uint32_t transceiver_;
  uint32_t runtime_;
};

class Relay;

struct ScriptTransform {
  uint32_t id = 0;
  std::mutex lock;
  uint32_t runtime = 0;
  uint32_t owner = 0;
  webrtc::scoped_refptr<Relay> relay;
  bool isVideoReceiver = false;
  bool wasVideoReceiver = false;
  webrtc::scoped_refptr<webrtc::RtpReceiverInterface> receiver;
  std::deque<std::unique_ptr<webrtc::TransformableFrameInterface>> early;
};

constexpr size_t kEarlyFrames = 60;

struct FrameSlot {
  std::mutex lock;
  uint32_t runtime = 0;
  std::unique_ptr<webrtc::TransformableFrameInterface> frame;
  webrtc::scoped_refptr<Relay> relay;
  bool isVideo = false;
  int refs = 1;
};

std::mutex framesMutex;
std::unordered_map<uint32_t, std::shared_ptr<FrameSlot>> frames;
std::unordered_map<uint32_t, std::shared_ptr<ScriptTransform>> transforms;

std::shared_ptr<FrameSlot> frameSlot(uint32_t handle) {
  std::lock_guard<std::mutex> lock(framesMutex);
  auto found = frames.find(handle);
  return found == frames.end() ? nullptr : found->second;
}

std::shared_ptr<ScriptTransform> scriptTransform(uint32_t id) {
  std::lock_guard<std::mutex> lock(framesMutex);
  auto found = transforms.find(id);
  return found == transforms.end() ? nullptr : found->second;
}

uint32_t keepFrame(std::unique_ptr<webrtc::TransformableFrameInterface> frame, webrtc::scoped_refptr<Relay> relay,
                   bool isVideo, uint32_t runtime) {
  auto slot = std::make_shared<FrameSlot>();
  slot->runtime = runtime;
  slot->frame = std::move(frame);
  slot->relay = std::move(relay);
  slot->isVideo = isVideo;
  uint32_t handle = nextHandle++;
  std::lock_guard<std::mutex> lock(framesMutex);
  frames[handle] = std::move(slot);
  return handle;
}

double microseconds(std::optional<webrtc::Timestamp> time) { return time.has_value() ? static_cast<double>(time->us()) : -1; }

void writeFrame(Writer &writer, webrtc::TransformableFrameInterface &frame, bool isVideo) {
  writer.number(webrtc::TimeMicros());
  writer.number(frame.GetSsrc()).number(frame.GetPayloadType());
  webrtc::RtpTimestampInfo timestamp = frame.GetRtpTimestampInfo();
  writer.number(std::visit([](auto value) { return static_cast<double>(value.value); }, timestamp));
  writer.number(microseconds(frame.ReceiveTime()));
  std::optional<webrtc::Timestamp> capture = frame.CaptureTime();
  bool isRemote = frame.GetDirection() == webrtc::TransformableFrameInterface::Direction::kReceiver;
  writer.flag(isRemote).number(microseconds(capture));
  std::optional<webrtc::TimeDelta> offset = frame.SenderCaptureTimeOffset();
  writer.flag(offset.has_value()).number(offset.has_value() ? static_cast<double>(offset->us()) : 0);
  writer.string(frame.GetMimeType());
  if (isVideo) {
    auto &video = static_cast<webrtc::TransformableVideoFrameInterface &>(frame);
    webrtc::VideoFrameMetadata metadata = video.Metadata();
    const std::vector<uint32_t> &csrcs = metadata.GetCsrcs();
    writer.number(static_cast<double>(csrcs.size()));
    for (uint32_t csrc : csrcs) writer.number(csrc);
    webrtc::VideoFrameType type = metadata.GetFrameType();
    writer.string(type == webrtc::VideoFrameType::kEmptyFrame ? "empty" : video.IsKeyFrame() ? "key" : "delta");
    std::optional<int64_t> frameId = metadata.GetFrameId();
    writer.flag(frameId.has_value()).number(frameId.has_value() ? static_cast<double>(*frameId) : 0);
    std::optional<std::span<const int64_t>> dependencies = metadata.GetDependencies();
    writer.number(dependencies.has_value() ? static_cast<double>(dependencies->size()) : -1);
    if (dependencies.has_value())
      for (int64_t dependency : *dependencies) writer.number(static_cast<double>(dependency));
    writer.number(metadata.GetWidth()).number(metadata.GetHeight());
    writer.number(metadata.GetSpatialIndex()).number(metadata.GetTemporalIndex());
  } else {
    auto &audio = static_cast<webrtc::TransformableAudioFrameInterface &>(frame);
    std::span<const uint32_t> csrcs = audio.GetContributingSources();
    writer.number(static_cast<double>(csrcs.size()));
    for (uint32_t csrc : csrcs) writer.number(csrc);
    std::optional<uint16_t> sequence = audio.SequenceNumber();
    writer.number(sequence.has_value() ? *sequence : -1);
    std::optional<uint8_t> level = audio.AudioLevel();
    writer.number(level.has_value() ? *level : -1);
  }
  std::span<const uint8_t> data = frame.GetData();
  writer.bytes(data.data(), data.size());
}

class Relay : public webrtc::FrameTransformerInterface {
 public:
  Relay(bool isVideo) : isVideo_(isVideo) {}

  void attach(std::shared_ptr<ScriptTransform> transform) {
    std::vector<webrtc::scoped_refptr<webrtc::TransformedFrameCallback>> all;
    bool isIdle = false;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      bool wasIdle = transform_ == nullptr;
      transform_ = std::move(transform);
      isIdle = transform_ == nullptr;
      if (wasIdle == isIdle) return;
      all = callbacks();
    }
    for (auto &callback : all) {
      if (isIdle)
        callback->StartShortCircuiting();
      else
        callback->StopShortCircuiting();
    }
  }

  void Transform(std::unique_ptr<webrtc::TransformableFrameInterface> frame) override {
    std::shared_ptr<ScriptTransform> transform;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      transform = transform_;
    }
    if (transform == nullptr) {
      send(std::move(frame));
      return;
    }
    std::lock_guard<std::mutex> lock(transform->lock);
    if (transform->runtime == 0) {
      if (transform->early.size() < kEarlyFrames) transform->early.push_back(std::move(frame));
      return;
    }
    dispatch(*transform, std::move(frame));
  }

  void dispatch(ScriptTransform &transform, std::unique_ptr<webrtc::TransformableFrameInterface> frame) {
    std::shared_ptr<Queue> target = queue(transform.runtime);
    if (target == nullptr) {
      send(std::move(frame));
      return;
    }
    Writer writer;
    writer.number(kFrame).number(transform.id);
    webrtc::TransformableFrameInterface &kept = *frame;
    uint32_t handle = keepFrame(std::move(frame), webrtc::scoped_refptr<Relay>(this), isVideo_, transform.runtime);
    writer.number(handle).flag(isVideo_);
    writeFrame(writer, kept, isVideo_);
    target->push(writer);
  }

  void send(std::unique_ptr<webrtc::TransformableFrameInterface> frame) {
    webrtc::scoped_refptr<webrtc::TransformedFrameCallback> callback;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      auto found = sinks_.find(frame->GetSsrc());
      if (found != sinks_.end())
        callback = found->second;
      else if (callback_ != nullptr)
        callback = callback_;
      else if (sinks_.size() == 1)
        callback = sinks_.begin()->second;
    }
    if (callback != nullptr) callback->OnTransformedFrame(std::move(frame));
  }

  void RegisterTransformedFrameCallback(webrtc::scoped_refptr<webrtc::TransformedFrameCallback> callback) override {
    bool isIdle = false;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      callback_ = callback;
      isIdle = transform_ == nullptr;
    }
    if (isIdle) callback->StartShortCircuiting();
  }

  void RegisterTransformedFrameSinkCallback(webrtc::scoped_refptr<webrtc::TransformedFrameCallback> callback,
                                            uint32_t ssrc) override {
    bool isIdle = false;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      sinks_[ssrc] = callback;
      isIdle = transform_ == nullptr;
    }
    if (isIdle) callback->StartShortCircuiting();
  }

  void UnregisterTransformedFrameCallback() override {
    std::lock_guard<std::mutex> lock(mutex_);
    callback_ = nullptr;
  }

  void UnregisterTransformedFrameSinkCallback(uint32_t ssrc) override {
    std::lock_guard<std::mutex> lock(mutex_);
    sinks_.erase(ssrc);
  }

 private:
  std::vector<webrtc::scoped_refptr<webrtc::TransformedFrameCallback>> callbacks() {
    std::vector<webrtc::scoped_refptr<webrtc::TransformedFrameCallback>> all;
    if (callback_ != nullptr) all.push_back(callback_);
    for (auto &[ssrc, callback] : sinks_) all.push_back(callback);
    return all;
  }

  bool isVideo_;
  std::mutex mutex_;
  std::shared_ptr<ScriptTransform> transform_;
  webrtc::scoped_refptr<webrtc::TransformedFrameCallback> callback_;
  std::map<uint32_t, webrtc::scoped_refptr<webrtc::TransformedFrameCallback>> sinks_;
};

struct Transceiver {
  uint32_t id = 0;
  webrtc::scoped_refptr<webrtc::RtpTransceiverInterface> transceiver;
  webrtc::scoped_refptr<Relay> senderRelay;
  webrtc::scoped_refptr<Relay> receiverRelay;
  uint32_t source = 0;
  uint32_t track = 0;
  std::unique_ptr<IncomingVideo> video;
  std::unique_ptr<IncomingAudio> audio;
  std::unique_ptr<Outgoing> sending;
  std::unique_ptr<DtmfObserver> dtmf;
  double volume = 0;

  ~Transceiver() {
    if (dtmf != nullptr) {
      webrtc::scoped_refptr<webrtc::DtmfSenderInterface> sender = transceiver->sender()->GetDtmfSender();
      if (sender != nullptr) sender->UnregisterObserver();
    }
    if (volume > 0 && audible.fetch_sub(1) == 1) setSpeakerOpen(false);
    webrtc::scoped_refptr<webrtc::MediaStreamTrackInterface> remote = transceiver->receiver()->track();
    if (video != nullptr) static_cast<webrtc::VideoTrackInterface *>(remote.get())->RemoveSink(video.get());
    if (audio != nullptr) static_cast<webrtc::AudioTrackInterface *>(remote.get())->RemoveSink(audio.get());
    const SnMediaTracks *table = hostTracks.load();
    if (table != nullptr && source != 0) table->source_end(source);
  }
};

std::string directionName(webrtc::RtpTransceiverDirection direction) {
  switch (direction) {
    case webrtc::RtpTransceiverDirection::kSendRecv: return "sendrecv";
    case webrtc::RtpTransceiverDirection::kSendOnly: return "sendonly";
    case webrtc::RtpTransceiverDirection::kRecvOnly: return "recvonly";
    case webrtc::RtpTransceiverDirection::kInactive: return "inactive";
    case webrtc::RtpTransceiverDirection::kStopped: return "stopped";
  }
  return "inactive";
}

webrtc::RtpTransceiverDirection parseDirection(const std::string &name) {
  if (name == "sendonly") return webrtc::RtpTransceiverDirection::kSendOnly;
  if (name == "recvonly") return webrtc::RtpTransceiverDirection::kRecvOnly;
  if (name == "inactive") return webrtc::RtpTransceiverDirection::kInactive;
  if (name == "stopped") return webrtc::RtpTransceiverDirection::kStopped;
  return webrtc::RtpTransceiverDirection::kSendRecv;
}

std::shared_ptr<Transceiver> adopt(Peer &peer, webrtc::scoped_refptr<webrtc::RtpTransceiverInterface> transceiver) {
  std::lock_guard<std::recursive_mutex> guard(peer.lock);
  for (const std::shared_ptr<Transceiver> &entry : peer.transceivers)
    if (entry->transceiver == transceiver) return entry;
  auto entry = std::make_shared<Transceiver>();
  entry->id = nextHandle++;
  entry->transceiver = std::move(transceiver);
  peer.transceivers.push_back(entry);
  if (webrtc::scoped_refptr<webrtc::DtmfSenderInterface> dtmf = entry->transceiver->sender()->GetDtmfSender()) {
    entry->dtmf = std::make_unique<DtmfObserver>(peer.id, entry->id, peer.runtime);
    dtmf->RegisterObserver(entry->dtmf.get());
  }
  const SnMediaTracks *table = hostTracks.load();
  if (table == nullptr) return entry;
  bool isVideo = entry->transceiver->media_type() == webrtc::MediaType::VIDEO;
  entry->source = table->source_create(isVideo ? kHostVideo : 0, SnTrackSource{nullptr, nullptr, nullptr});
  table->source_set_muted(entry->source, true);
  entry->track = table->track_create(entry->source);
  webrtc::scoped_refptr<webrtc::MediaStreamTrackInterface> remote = entry->transceiver->receiver()->track();
  if (isVideo) {
    entry->video = std::make_unique<IncomingVideo>(entry->source);
    static_cast<webrtc::VideoTrackInterface *>(remote.get())->AddOrUpdateSink(entry->video.get(), webrtc::VideoSinkWants());
  } else {
    entry->audio = std::make_unique<IncomingAudio>(entry->source);
    auto *audioTrack = static_cast<webrtc::AudioTrackInterface *>(remote.get());
    audioTrack->AddSink(entry->audio.get());
    audioTrack->GetSource()->SetVolume(0);
  }
  return entry;
}

void writeStrings(Writer &writer, const std::vector<std::string> &strings) {
  writer.number(static_cast<double>(strings.size()));
  for (const std::string &text : strings) writer.string(text);
}

void writeTransceivers(Writer &writer, Peer &peer) {
  std::lock_guard<std::recursive_mutex> guard(peer.lock);
  std::vector<webrtc::scoped_refptr<webrtc::RtpTransceiverInterface>> all = peer.pc->GetTransceivers();
  writer.number(static_cast<double>(all.size()));
  for (webrtc::scoped_refptr<webrtc::RtpTransceiverInterface> &transceiver : all) {
    std::shared_ptr<Transceiver> entry = adopt(peer, transceiver);
    std::optional<webrtc::RtpTransceiverDirection> current = transceiver->current_direction();
    writer.number(entry->id).string(transceiver->mid().value_or(""));
    writer.string(transceiver->media_type() == webrtc::MediaType::VIDEO ? "video" : "audio");
    writer.string(directionName(transceiver->direction()));
    writer.string(current.has_value() ? directionName(*current) : "");
    std::optional<webrtc::RtpTransceiverDirection> fired = transceiver->fired_direction();
    writer.string(fired.has_value() ? directionName(*fired) : "");
    writer.flag(transceiver->stopped()).flag(transceiver->stopping());
    writer.number(entry->track).string(transceiver->receiver()->track()->id());
    writeStrings(writer, transceiver->receiver()->stream_ids());
    writer.number(entry->sending != nullptr ? entry->sending->hostTrack : 0);
    writeStrings(writer, transceiver->sender()->stream_ids());
    writeDtls(writer, peer, transceiver->sender()->dtls_transport());
    writeDtls(writer, peer, transceiver->receiver()->dtls_transport());
  }
}

std::shared_ptr<Transceiver> findTransceiver(Peer &peer, uint32_t id) {
  std::lock_guard<std::recursive_mutex> guard(peer.lock);
  for (const std::shared_ptr<Transceiver> &entry : peer.transceivers)
    if (entry->id == id) return entry;
  return nullptr;
}

std::vector<std::string> readStrings(Reader &reader) {
  std::vector<std::string> strings;
  int count = reader.integer();
  for (int i = 0; i < count; i++) strings.push_back(reader.string());
  return strings;
}

double finish(Peer &peer, Writer &writer, const webrtc::RTCError &error, uint32_t id, void *out, size_t size) {
  if (!error.ok()) {
    fail(writer, error, out, size);
    return 0;
  }
  writeTransceivers(writer, peer);
  writer.copy(out, size);
  return id;
}

double addTrack(Peer &peer, Reader &reader, void *out, size_t size) {
  uint32_t hostTrack = static_cast<uint32_t>(reader.number());
  std::vector<std::string> streams = readStrings(reader);
  std::unique_ptr<Outgoing> sending = outgoing(hostTrack);
  Writer writer;
  if (sending == nullptr) return finish(peer, writer, webrtc::RTCError(webrtc::RTCErrorType::INTERNAL_ERROR), 0, out, size);
  auto result = peer.pc->AddTrack(sending->track, streams);
  if (!result.ok()) return finish(peer, writer, result.error(), 0, out, size);
  webrtc::scoped_refptr<webrtc::RtpSenderInterface> sender = result.MoveValue();
  for (webrtc::scoped_refptr<webrtc::RtpTransceiverInterface> &transceiver : peer.pc->GetTransceivers())
    if (transceiver->sender() == sender) {
      std::shared_ptr<Transceiver> entry = adopt(peer, transceiver);
      entry->sending = std::move(sending);
      return finish(peer, writer, webrtc::RTCError::OK(), entry->id, out, size);
    }
  return finish(peer, writer, webrtc::RTCError(webrtc::RTCErrorType::INTERNAL_ERROR), 0, out, size);
}

double addTransceiver(Peer &peer, Reader &reader, void *out, size_t size) {
  uint32_t hostTrack = static_cast<uint32_t>(reader.number());
  std::string kind = reader.string();
  webrtc::RtpTransceiverInit init;
  init.direction = parseDirection(reader.string());
  init.stream_ids = readStrings(reader);
  Writer writer;
  std::unique_ptr<Outgoing> sending = outgoing(hostTrack);
  auto result = sending != nullptr
                    ? peer.pc->AddTransceiver(sending->track, init)
                    : peer.pc->AddTransceiver(kind == "video" ? webrtc::MediaType::VIDEO : webrtc::MediaType::AUDIO, init);
  if (!result.ok()) return finish(peer, writer, result.error(), 0, out, size);
  std::shared_ptr<Transceiver> entry = adopt(peer, result.MoveValue());
  entry->sending = std::move(sending);
  return finish(peer, writer, webrtc::RTCError::OK(), entry->id, out, size);
}

double changeTransceiver(Peer &peer, uint32_t op, Reader &reader, void *out, size_t size) {
  std::shared_ptr<Transceiver> entry = findTransceiver(peer, static_cast<uint32_t>(reader.number()));
  Writer writer;
  if (entry == nullptr) return finish(peer, writer, webrtc::RTCError(webrtc::RTCErrorType::INVALID_STATE), 0, out, size);
  webrtc::RTCError error = webrtc::RTCError::OK();
  if (op == kRemoveTrack) {
    error = peer.pc->RemoveTrackOrError(entry->transceiver->sender());
    if (error.ok()) entry->sending = nullptr;
  } else if (op == kReplaceTrack) {
    std::unique_ptr<Outgoing> sending = outgoing(static_cast<uint32_t>(reader.number()));
    if (!entry->transceiver->sender()->SetTrack(sending != nullptr ? sending->track.get() : nullptr))
      error = webrtc::RTCError(webrtc::RTCErrorType::INVALID_MODIFICATION);
    else
      entry->sending = std::move(sending);
  } else if (op == kSetDirection) {
    error = entry->transceiver->SetDirectionWithError(parseDirection(reader.string()));
  } else if (op == kStopTransceiver) {
    error = entry->transceiver->StopStandard();
  } else if (op == kSetVolume && entry->audio != nullptr) {
    double volume = std::clamp(reader.number(), 0.0, 10.0);
    webrtc::scoped_refptr<webrtc::MediaStreamTrackInterface> remote = entry->transceiver->receiver()->track();
    static_cast<webrtc::AudioTrackInterface *>(remote.get())->GetSource()->SetVolume(volume);
    if (entry->volume == 0 && volume > 0 && audible.fetch_add(1) == 0) setSpeakerOpen(true);
    if (entry->volume > 0 && volume == 0 && audible.fetch_sub(1) == 1) setSpeakerOpen(false);
    entry->volume = volume;
  }
  return finish(peer, writer, error, entry->id, out, size);
}

void writeCodecs(Writer &writer, const std::vector<webrtc::RtpCodecCapability> &codecs) {
  writer.number(static_cast<double>(codecs.size()));
  for (const webrtc::RtpCodecCapability &codec : codecs) {
    std::string fmtp;
    for (const auto &[key, value] : codec.parameters) {
      if (!fmtp.empty()) fmtp += ";";
      fmtp += key.empty() ? value : key + "=" + value;
    }
    writer.string(codec.mime_type());
    writer.number(codec.clock_rate.has_value() ? *codec.clock_rate : -1);
    writer.number(codec.num_channels.has_value() ? *codec.num_channels : -1);
    writer.flag(!codec.parameters.empty()).string(fmtp);
  }
}

void writeExtensions(Writer &writer, const std::vector<webrtc::RtpHeaderExtensionCapability> &extensions) {
  writer.number(static_cast<double>(extensions.size()));
  for (const webrtc::RtpHeaderExtensionCapability &extension : extensions)
    writer.string(extension.uri).string(directionName(extension.direction));
}

double capabilities(Reader &reader, void *out, size_t size) {
  bool isSender = reader.flag();
  webrtc::MediaType kind = reader.string() == "video" ? webrtc::MediaType::VIDEO : webrtc::MediaType::AUDIO;
  webrtc::RtpCapabilities found = isSender ? engine().factory()->GetRtpSenderCapabilities(kind)
                                           : engine().factory()->GetRtpReceiverCapabilities(kind);
  Writer writer;
  writeCodecs(writer, found.codecs);
  writer.number(static_cast<double>(found.header_extensions.size()));
  for (const webrtc::RtpHeaderExtensionCapability &extension : found.header_extensions) writer.string(extension.uri);
  writer.copy(out, size);
  return 1;
}

double attachTransform(Transceiver &entry, Reader &reader);

double rtpOp(Peer &peer, uint32_t op, Reader &reader, void *out, size_t size) {
  std::shared_ptr<Transceiver> entry = findTransceiver(peer, static_cast<uint32_t>(reader.number()));
  Writer writer;
  if (entry == nullptr) {
    fail(writer, webrtc::RTCError(webrtc::RTCErrorType::INVALID_STATE), out, size);
    return 0;
  }
  webrtc::RtpTransceiverInterface &transceiver = *entry->transceiver;
  webrtc::RTCError error = webrtc::RTCError::OK();
  if (op == kSetCodecPreferences) {
    std::vector<webrtc::RtpCodecCapability> codecs(static_cast<size_t>(reader.number()));
    for (webrtc::RtpCodecCapability &codec : codecs) {
      codec.kind = reader.string() == "video" ? webrtc::MediaType::VIDEO : webrtc::MediaType::AUDIO;
      codec.name = reader.string();
      codec.clock_rate = reader.integer();
      int channels = reader.integer();
      if (channels >= 0) codec.num_channels = channels;
      size_t count = static_cast<size_t>(reader.number());
      for (size_t index = 0; index < count; index++) {
        std::string key = reader.string();
        codec.parameters[key] = reader.string();
      }
    }
    error = transceiver.SetCodecPreferences(codecs);
  } else if (op == kHeaderExtensions) {
    writeExtensions(writer, reader.flag() ? transceiver.GetNegotiatedHeaderExtensions()
                                          : transceiver.GetHeaderExtensionsToNegotiate());
  } else if (op == kSetHeaderExtensions) {
    std::vector<webrtc::RtpHeaderExtensionCapability> extensions;
    size_t count = static_cast<size_t>(reader.number());
    for (size_t index = 0; index < count; index++) {
      std::string uri = reader.string();
      extensions.emplace_back(uri, webrtc::RtpHeaderExtensionId(1), parseDirection(reader.string()));
    }
    error = transceiver.SetHeaderExtensionsToNegotiate(extensions);
  } else if (op == kAttachTransform) {
    attachTransform(*entry, reader);
  } else if (op == kSetJitterTarget) {
    double target = reader.number();
    transceiver.receiver()->SetJitterBufferMinimumDelay(target < 0 ? std::nullopt : std::optional<double>(target));
  }
  if (!error.ok()) {
    fail(writer, error, out, size);
    return 0;
  }
  writer.copy(out, size);
  return 1;
}

double createTransform(Reader &reader) {
  auto transform = std::make_shared<ScriptTransform>();
  transform->id = nextHandle++;
  transform->owner = static_cast<uint32_t>(reader.number());
  std::lock_guard<std::mutex> lock(framesMutex);
  transforms[transform->id] = transform;
  return transform->id;
}

double bindTransform(Reader &reader) {
  std::shared_ptr<ScriptTransform> transform = scriptTransform(static_cast<uint32_t>(reader.number()));
  if (transform == nullptr) return 0;
  std::lock_guard<std::mutex> lock(transform->lock);
  transform->runtime = static_cast<uint32_t>(reader.number());
  transform->owner = transform->runtime;
  if (transform->relay != nullptr)
    for (auto &frame : transform->early) transform->relay->dispatch(*transform, std::move(frame));
  transform->early.clear();
  return 1;
}

std::vector<std::unique_ptr<webrtc::TransformableFrameInterface>> releaseTransforms(
    Transceiver &entry, bool isSender, const std::shared_ptr<ScriptTransform> &kept) {
  std::vector<std::unique_ptr<webrtc::TransformableFrameInterface>> held;
  webrtc::scoped_refptr<Relay> &relay = isSender ? entry.senderRelay : entry.receiverRelay;
  std::vector<std::shared_ptr<ScriptTransform>> all;
  {
    std::lock_guard<std::mutex> guard(framesMutex);
    for (auto &[id, transform] : transforms) all.push_back(transform);
  }
  bool wasAttached = false;
  for (auto &transform : all) {
    if (transform == kept) continue;
    std::lock_guard<std::mutex> lock(transform->lock);
    if (transform->relay != relay) continue;
    wasAttached = true;
    for (auto &frame : transform->early) held.push_back(std::move(frame));
    transform->early.clear();
    transform->relay = nullptr;
    transform->isVideoReceiver = false;
    transform->receiver = nullptr;
  }
  if (wasAttached && isSender && entry.transceiver->media_type() == webrtc::MediaType::VIDEO)
    entry.transceiver->sender()->GenerateKeyFrame({});
  return held;
}

double attachTransform(Transceiver &entry, Reader &reader) {
  bool isSender = reader.flag();
  uint32_t id = static_cast<uint32_t>(reader.number());
  std::shared_ptr<ScriptTransform> transform = id == 0 ? nullptr : scriptTransform(id);
  webrtc::scoped_refptr<Relay> &relay = isSender ? entry.senderRelay : entry.receiverRelay;
  if (transform == nullptr) {
    if (relay == nullptr) return 1;
    relay->attach(nullptr);
    for (auto &frame : releaseTransforms(entry, isSender, nullptr)) relay->send(std::move(frame));
    return 1;
  }
  bool isVideo = entry.transceiver->media_type() == webrtc::MediaType::VIDEO;
  bool isNew = relay == nullptr;
  if (isNew) relay = webrtc::make_ref_counted<Relay>(isVideo);
  {
    std::lock_guard<std::mutex> lock(transform->lock);
    transform->relay = relay;
    transform->isVideoReceiver = isVideo && !isSender;
    transform->wasVideoReceiver = transform->wasVideoReceiver || transform->isVideoReceiver;
    transform->receiver = isSender ? nullptr : entry.transceiver->receiver();
  }
  relay->attach(transform);
  for (auto &frame : releaseTransforms(entry, isSender, transform)) relay->Transform(std::move(frame));
  if (isNew) {
    if (isSender)
      entry.transceiver->sender()->SetFrameTransformer(relay);
    else
      entry.transceiver->receiver()->SetFrameTransformer(relay);
  }
  return 1;
}

double keyFrameRequest(Reader &reader) {
  std::shared_ptr<ScriptTransform> transform = scriptTransform(static_cast<uint32_t>(reader.number()));
  if (transform == nullptr) return 0;
  webrtc::scoped_refptr<webrtc::RtpReceiverInterface> receiver;
  {
    std::lock_guard<std::mutex> lock(transform->lock);
    if (!transform->wasVideoReceiver) return 0;
    if (transform->isVideoReceiver) receiver = transform->receiver;
  }
  if (receiver == nullptr) return 1;
  webrtc::scoped_refptr<webrtc::MediaStreamTrackInterface> track = receiver->track();
  if (track != nullptr && track->kind() == webrtc::MediaStreamTrackInterface::kVideoKind)
    static_cast<webrtc::VideoTrackInterface *>(track.get())->GetSource()->GenerateKeyFrame();
  return 1;
}

double writeFrameBack(Reader &reader, const void *data, size_t length) {
  std::shared_ptr<FrameSlot> slot = frameSlot(static_cast<uint32_t>(reader.number()));
  bool hasData = reader.flag();
  if (slot == nullptr) return 0;
  std::unique_ptr<webrtc::TransformableFrameInterface> frame;
  webrtc::scoped_refptr<Relay> relay;
  {
    std::lock_guard<std::mutex> lock(slot->lock);
    if (slot->frame == nullptr || slot->relay == nullptr) return 0;
    frame = std::move(slot->frame);
    relay = slot->relay;
  }
  if (hasData) frame->SetData(std::span<const uint8_t>(static_cast<const uint8_t *>(data), length));
  relay->send(std::move(frame));
  return 1;
}

double setFrameData(Reader &reader, const void *data, size_t length) {
  std::shared_ptr<FrameSlot> slot = frameSlot(static_cast<uint32_t>(reader.number()));
  if (slot == nullptr) return 0;
  std::lock_guard<std::mutex> lock(slot->lock);
  if (slot->frame == nullptr) return 0;
  slot->frame->SetData(std::span<const uint8_t>(static_cast<const uint8_t *>(data), length));
  return 1;
}

double retainFrame(Reader &reader) {
  std::shared_ptr<FrameSlot> slot = frameSlot(static_cast<uint32_t>(reader.number()));
  if (slot == nullptr) return 0;
  std::lock_guard<std::mutex> lock(slot->lock);
  slot->refs += 1;
  return 1;
}

double readFrame(Reader &reader, void *out, size_t size) {
  std::shared_ptr<FrameSlot> slot = frameSlot(static_cast<uint32_t>(reader.number()));
  if (slot == nullptr) return 0;
  Writer writer;
  {
    std::lock_guard<std::mutex> lock(slot->lock);
    if (slot->frame == nullptr) return 0;
    writer.flag(slot->isVideo);
    writeFrame(writer, *slot->frame, slot->isVideo);
  }
  return static_cast<double>(writer.copy(out, size));
}

double cloneFrame(Reader &reader) {
  std::shared_ptr<FrameSlot> slot = frameSlot(static_cast<uint32_t>(reader.number()));
  if (slot == nullptr) return 0;
  std::unique_ptr<webrtc::TransformableFrameInterface> clone;
  bool hasTimestamp = reader.flag();
  uint32_t timestamp = static_cast<uint32_t>(reader.number());
  {
    std::lock_guard<std::mutex> lock(slot->lock);
    if (slot->frame == nullptr) return 0;
    if (slot->isVideo) {
      auto *video = static_cast<webrtc::TransformableVideoFrameInterface *>(slot->frame.get());
      std::unique_ptr<webrtc::TransformableVideoFrameInterface> copy = webrtc::CloneSenderVideoFrame(video);
      bool hasFrameId = reader.flag();
      double frameId = reader.number();
      int count = reader.integer();
      std::vector<int64_t> dependencies;
      for (int index = 0; index < count; index++) dependencies.push_back(static_cast<int64_t>(reader.number()));
      webrtc::VideoFrameMetadata metadata = copy->Metadata();
      if (hasFrameId) metadata.SetFrameId(static_cast<int64_t>(frameId));
      if (count >= 0) metadata.SetDependencies(std::span<const int64_t>(dependencies));
      copy->SetMetadata(metadata);
      clone = std::move(copy);
    } else {
      auto *audio = static_cast<webrtc::TransformableAudioFrameInterface *>(slot->frame.get());
      std::unique_ptr<webrtc::TransformableAudioFrameInterface> copy =
          audio->GetDirection() == webrtc::TransformableFrameInterface::Direction::kReceiver
              ? webrtc::CloneReceiverAudioFrame(audio)
              : webrtc::CloneSenderAudioFrame(audio);
      bool hasPayload = reader.flag();
      int payload = reader.integer();
      bool hasCapture = reader.flag();
      double capture = reader.number();
      bool hasLevel = reader.flag();
      int level = reader.integer();
      if (hasPayload && copy->CanSetPayloadType()) copy->SetPayloadType(static_cast<uint8_t>(payload));
      if (hasCapture && copy->CanSetCaptureTime())
        copy->SetCaptureTime(webrtc::Timestamp::Micros(webrtc::TimeMicros() + static_cast<int64_t>(capture)));
      if (hasLevel && copy->CanSetAudioLevel())
        copy->SetAudioLevel(level < 0 ? std::nullopt : std::optional<uint8_t>(static_cast<uint8_t>(level)));
      clone = std::move(copy);
    }
  }
  if (clone == nullptr) return 0;
  if (hasTimestamp) clone->SetRTPTimestamp(timestamp);
  return keepFrame(std::move(clone), nullptr, slot->isVideo, slot->runtime);
}

double transferChannel(Reader &reader, void *out, size_t size) {
  std::shared_ptr<Channel> channel = engine().channel(static_cast<uint32_t>(reader.number()));
  if (channel == nullptr) return 0;
  uint32_t runtime = static_cast<uint32_t>(reader.number());
  channel->observer->move(runtime);
  Writer writer;
  writeChannel(writer, *channel);
  writer.number(static_cast<double>(channel->channel->buffered_amount()));
  writer.copy(out, size);
  if (runtime != 0 && channel->channel->state() != webrtc::DataChannelInterface::kConnecting)
    channel->observer->OnStateChange();
  return 1;
}

void releaseRuntime(uint32_t runtime) {
  std::vector<std::shared_ptr<FrameSlot>> slots;
  std::vector<std::shared_ptr<ScriptTransform>> bound;
  {
    std::lock_guard<std::mutex> lock(framesMutex);
    std::erase_if(frames, [&](auto &entry) {
      if (entry.second->runtime != runtime) return false;
      slots.push_back(std::move(entry.second));
      return true;
    });
    std::erase_if(transforms, [&](auto &entry) {
      if (entry.second->owner != runtime) return false;
      bound.push_back(std::move(entry.second));
      return true;
    });
  }
  if (instance != nullptr) instance->releaseRuntime(runtime);
}

void releaseFrame(uint32_t handle) {
  std::shared_ptr<FrameSlot> slot;
  {
    std::lock_guard<std::mutex> lock(framesMutex);
    auto found = frames.find(handle);
    if (found == frames.end()) {
      transforms.erase(handle);
      return;
    }
    slot = found->second;
    std::lock_guard<std::mutex> guard(slot->lock);
    slot->refs -= 1;
    if (slot->refs > 0) return;
    frames.erase(found);
  }
}

void writeState(Writer &writer, Peer &peer) {
  webrtc::PeerConnectionInterface &pc = *peer.pc;
  writer.string(signalingName(pc.signaling_state()));
  writeDescriptions(writer, pc);
  writeTransports(writer, peer);
  writeTransceivers(writer, peer);
}

class DescriptionObserver : public webrtc::CreateSessionDescriptionObserver {
 public:
  DescriptionObserver(uint32_t request, uint32_t runtime) : request_(request), runtime_(runtime) {}

  void OnSuccess(webrtc::SessionDescriptionInterface *description) override {
    std::unique_ptr<webrtc::SessionDescriptionInterface> owned(description);
    Writer writer;
    writer.number(kResult).number(request_).flag(true);
    writeDescription(writer, owned.get());
    post(runtime_, writer);
  }

  void OnFailure(webrtc::RTCError error) override {
    Writer writer;
    writer.number(kResult).number(request_).flag(false).error(error);
    post(runtime_, writer);
  }

 private:
  uint32_t request_;
  uint32_t runtime_;
};

struct WriteValue {
  Writer &writer;

  void item(bool value) { writer.flag(value); }
  void item(const std::string &value) { writer.string(value); }
  template <typename T>
  void item(const T &value) {
    writer.number(static_cast<double>(value));
  }

  template <typename T>
  int tag() {
    if constexpr (std::is_same_v<T, bool>) return 0;
    if constexpr (std::is_same_v<T, std::string>) return 2;
    return 1;
  }

  template <typename T>
  void operator()(const std::optional<std::vector<T>> *attribute) {
    writer.number(3 + tag<T>()).number(static_cast<double>(attribute->value().size()));
    for (const T &value : attribute->value()) item(value);
  }

  template <typename T>
  void operator()(const std::optional<std::map<std::string, T>> *attribute) {
    writer.number(6).number(static_cast<double>(attribute->value().size()));
    for (const auto &[key, value] : attribute->value()) {
      writer.string(key);
      item(value);
    }
  }

  template <typename T>
  void operator()(const std::optional<T> *attribute) {
    writer.number(tag<T>());
    item(attribute->value());
  }
};

void postReport(uint32_t request, uint32_t runtime, const webrtc::RTCStatsReport *report) {
  Writer writer;
  writer.number(kResult).number(request).flag(true).number(report == nullptr ? 0 : static_cast<double>(report->size()));
  if (report != nullptr)
    for (const webrtc::RTCStats &stats : *report) {
      std::vector<webrtc::Attribute> attributes = stats.Attributes();
      writer.string(stats.type()).string(stats.id()).number(stats.timestamp().us() / 1000.0);
      writer.number(static_cast<double>(std::count_if(attributes.begin(), attributes.end(),
                                                      [](const webrtc::Attribute &attribute) { return attribute.has_value(); })));
      for (const webrtc::Attribute &attribute : attributes) {
        if (!attribute.has_value()) continue;
        writer.string(attribute.name());
        std::visit(WriteValue{writer}, attribute.as_variant());
      }
    }
  post(runtime, writer);
}

class StatsObserver : public webrtc::RTCStatsCollectorCallback {
 public:
  StatsObserver(uint32_t request, uint32_t runtime) : request_(request), runtime_(runtime) {}

  void OnStatsDelivered(const webrtc::scoped_refptr<const webrtc::RTCStatsReport> &report) override {
    postReport(request_, runtime_, report.get());
  }

 private:
  uint32_t request_;
  uint32_t runtime_;
};

class FinalStats : public webrtc::RTCStatsCollectorCallback {
 public:
  void OnStatsDelivered(const webrtc::scoped_refptr<const webrtc::RTCStatsReport> &report) override {
    std::lock_guard<std::mutex> lock(mutex_);
    report_ = report;
    isDone_ = true;
    done_.notify_all();
  }

  webrtc::scoped_refptr<const webrtc::RTCStatsReport> wait() {
    std::unique_lock<std::mutex> lock(mutex_);
    done_.wait_for(lock, std::chrono::seconds(2), [this] { return isDone_; });
    return report_;
  }

 private:
  std::mutex mutex_;
  std::condition_variable done_;
  bool isDone_ = false;
  webrtc::scoped_refptr<const webrtc::RTCStatsReport> report_;
};

void closePeer(Peer &peer) {
  peer.pc->Close();
  auto final = webrtc::make_ref_counted<FinalStats>();
  peer.pc->GetStats(final.get());
  engine().close(peer.id, ClosedPeer{peer.runtime, final->wait()});
}

double closedStats(uint32_t id, Reader &reader) {
  std::optional<ClosedPeer> closed = engine().closedPeer(id);
  if (!closed.has_value()) return 0;
  uint32_t request = static_cast<uint32_t>(reader.number());
  postReport(request, closed->runtime, reader.integer() == 0 ? closed->report.get() : nullptr);
  return 1;
}

double dtmf(Peer &peer, uint32_t op, Reader &reader) {
  std::shared_ptr<Transceiver> entry = findTransceiver(peer, static_cast<uint32_t>(reader.number()));
  if (entry == nullptr) return 0;
  webrtc::scoped_refptr<webrtc::DtmfSenderInterface> sender = entry->transceiver->sender()->GetDtmfSender();
  if (sender == nullptr) return 0;
  if (op == kCanInsertDtmf) return sender->CanInsertDtmf() ? 1 : 0;
  std::string tones = reader.string();
  int duration = reader.integer();
  int gap = reader.integer();
  return sender->InsertDtmf(tones, duration, gap) ? 1 : 0;
}

double getStats(Peer &peer, Reader &reader) {
  uint32_t request = static_cast<uint32_t>(reader.number());
  int selector = reader.integer();
  std::shared_ptr<Transceiver> entry = selector == 0 ? nullptr : findTransceiver(peer, static_cast<uint32_t>(reader.number()));
  auto observer = webrtc::make_ref_counted<StatsObserver>(request, peer.runtime);
  if (entry == nullptr)
    peer.pc->GetStats(observer.get());
  else if (selector == 1)
    peer.pc->GetStats(entry->transceiver->sender(), observer);
  else
    peer.pc->GetStats(entry->transceiver->receiver(), observer);
  return 1;
}

void completeSet(uint32_t request, uint32_t runtime, const std::weak_ptr<Peer> &weak, const webrtc::RTCError &error) {
  Writer writer;
  writer.number(kResult).number(request).flag(error.ok());
  if (!error.ok()) writer.error(error);
  std::shared_ptr<Peer> peer = weak.lock();
  if (error.ok() && peer != nullptr) writeState(writer, *peer);
  post(runtime, writer);
}

class SetLocalObserver : public webrtc::SetLocalDescriptionObserverInterface {
 public:
  SetLocalObserver(uint32_t request, uint32_t runtime, std::weak_ptr<Peer> peer)
      : request_(request), runtime_(runtime), peer_(std::move(peer)) {}

  void OnSetLocalDescriptionComplete(webrtc::RTCError error) override { completeSet(request_, runtime_, peer_, error); }

 private:
  uint32_t request_;
  uint32_t runtime_;
  std::weak_ptr<Peer> peer_;
};

class SetRemoteObserver : public webrtc::SetRemoteDescriptionObserverInterface {
 public:
  SetRemoteObserver(uint32_t request, uint32_t runtime, std::weak_ptr<Peer> peer)
      : request_(request), runtime_(runtime), peer_(std::move(peer)) {}

  void OnSetRemoteDescriptionComplete(webrtc::RTCError error) override { completeSet(request_, runtime_, peer_, error); }

 private:
  uint32_t request_;
  uint32_t runtime_;
  std::weak_ptr<Peer> peer_;
};

void readConfiguration(Reader &reader, webrtc::PeerConnectionInterface::RTCConfiguration &config) {
  int servers = reader.integer();
  for (int i = 0; i < servers; i++) {
    webrtc::PeerConnectionInterface::IceServer server;
    int urls = reader.integer();
    for (int j = 0; j < urls; j++) server.urls.push_back(reader.string());
    server.username = reader.string();
    server.password = reader.string();
    config.servers.push_back(std::move(server));
  }
  std::string policy = reader.string();
  config.type = policy == "relay" ? webrtc::PeerConnectionInterface::kRelay : webrtc::PeerConnectionInterface::kAll;
  std::string bundle = reader.string();
  config.bundle_policy = bundle == "max-compat"   ? webrtc::PeerConnectionInterface::kBundlePolicyMaxCompat
                         : bundle == "max-bundle" ? webrtc::PeerConnectionInterface::kBundlePolicyMaxBundle
                                                  : webrtc::PeerConnectionInterface::kBundlePolicyBalanced;
  config.rtcp_mux_policy = reader.string() == "negotiate" ? webrtc::PeerConnectionInterface::kRtcpMuxPolicyNegotiate
                                                          : webrtc::PeerConnectionInterface::kRtcpMuxPolicyRequire;
  config.ice_candidate_pool_size = reader.integer();
  config.crypto_options = webrtc::CryptoOptions();
  config.crypto_options.srtp.enable_gcm_crypto_suites = true;
  config.enable_implicit_rollback = true;
  config.set_experiment_cpu_load_estimator(true);
  config.pacer_burst_interval = webrtc::TimeDelta::Millis(40);
}

size_t fail(Writer &writer, const webrtc::RTCError &error, void *out, size_t size) {
  writer.error(error);
  return writer.copy(out, size);
}

double createPeer(Reader &reader, void *out, size_t size) {
  uint32_t runtime = static_cast<uint32_t>(reader.number());
  webrtc::PeerConnectionInterface::RTCConfiguration config;
  config.set_stats_timestamp_with_environment_clock(false);
  readConfiguration(reader, config);
  int certificates = reader.integer();
  for (int i = 0; i < certificates; i++)
    if (webrtc::scoped_refptr<webrtc::RTCCertificate> found = engine().certificate(static_cast<uint32_t>(reader.number())))
      config.certificates.push_back(found);
  bool isEnumerating = reader.flag();
  auto peer = std::make_shared<Peer>();
  peer->id = nextHandle++;
  peer->runtime = runtime;
  peer->observer = std::make_unique<PeerObserver>(peer->id, runtime);
  webrtc::PeerConnectionDependencies deps(peer->observer.get());
  deps.allocator = engine().allocator(isEnumerating);
  auto result = engine().factory()->CreatePeerConnectionOrError(config, std::move(deps));
  if (!result.ok()) {
    Writer writer;
    fail(writer, result.error(), out, size);
    return 0;
  }
  peer->pc = result.MoveValue();
  peer->observer->attach(peer.get(), peer->pc.get());
  return engine().add(peer);
}

double setConfiguration(Peer &peer, Reader &reader, void *out, size_t size) {
  webrtc::PeerConnectionInterface::RTCConfiguration config = peer.pc->GetConfiguration();
  config.servers.clear();
  readConfiguration(reader, config);
  webrtc::RTCError error = peer.pc->SetConfiguration(config);
  if (error.ok()) return 1;
  Writer writer;
  fail(writer, error, out, size);
  return 0;
}

std::unique_ptr<webrtc::SessionDescriptionInterface> description(const std::string &type, const std::string &sdp,
                                                                  bool isLocal, webrtc::RTCError &error) {
  std::optional<webrtc::SdpType> kind = webrtc::SdpTypeFromString(type);
  webrtc::SdpParseError parse;
  std::unique_ptr<webrtc::SessionDescriptionInterface> result =
      kind ? webrtc::CreateSessionDescription(*kind, sdp, &parse) : nullptr;
  if (result == nullptr) {
    std::string message = "Failed to parse SessionDescription. " + parse.line + " " + parse.description;
    error = webrtc::RTCError(
        isLocal ? webrtc::RTCErrorType::INTERNAL_ERROR : webrtc::RTCErrorType::UNSUPPORTED_OPERATION, message);
  }
  return result;
}

void fireResult(uint32_t request, uint32_t runtime, const webrtc::RTCError &error) {
  Writer writer;
  writer.number(kResult).number(request).flag(false).error(error);
  post(runtime, writer);
}

double setDescription(std::shared_ptr<Peer> peer, Reader &reader, bool isLocal) {
  uint32_t request = static_cast<uint32_t>(reader.number());
  bool isImplicit = reader.flag();
  std::string type = reader.string();
  std::string sdp = reader.string();
  if (isLocal && isImplicit) {
    peer->pc->SetLocalDescription(webrtc::make_ref_counted<SetLocalObserver>(request, peer->runtime, peer));
    return 1;
  }
  webrtc::RTCError error;
  std::unique_ptr<webrtc::SessionDescriptionInterface> parsed = description(type, sdp, isLocal, error);
  if (parsed == nullptr) {
    fireResult(request, peer->runtime, error);
    return 1;
  }
  if (isLocal)
    peer->pc->SetLocalDescription(std::move(parsed), webrtc::make_ref_counted<SetLocalObserver>(request, peer->runtime, peer));
  else
    peer->pc->SetRemoteDescription(std::move(parsed),
                                   webrtc::make_ref_counted<SetRemoteObserver>(request, peer->runtime, peer));
  return 1;
}

double addCandidate(std::shared_ptr<Peer> peer, Reader &reader) {
  uint32_t request = static_cast<uint32_t>(reader.number());
  std::string candidate = reader.string();
  std::string mid = reader.string();
  int index = reader.integer();
  std::unique_ptr<webrtc::IceCandidate> parsed(webrtc::CreateIceCandidate(mid, index, candidate, nullptr));
  std::weak_ptr<Peer> weak = peer;
  uint32_t runtime = peer->runtime;
  peer->pc->AddIceCandidate(std::move(parsed), [request, runtime, weak](webrtc::RTCError error) {
    Writer writer;
    writer.number(kResult).number(request).flag(error.ok());
    if (!error.ok()) writer.error(error);
    std::shared_ptr<Peer> peer = weak.lock();
    if (peer != nullptr) writeState(writer, *peer);
    post(runtime, writer);
  });
  return 1;
}

double createChannel(Peer &peer, Reader &reader, void *out, size_t size) {
  std::string label = reader.string();
  webrtc::DataChannelInit init;
  init.ordered = reader.flag();
  int lifetime = reader.integer();
  int retransmits = reader.integer();
  if (lifetime >= 0) init.maxRetransmitTime = lifetime;
  if (retransmits >= 0) init.maxRetransmits = retransmits;
  init.protocol = reader.string();
  init.negotiated = reader.flag();
  init.id = reader.integer();
  int priority = reader.integer();
  if (priority >= 0) init.priority = webrtc::PriorityValue(static_cast<webrtc::Priority>(priority));
  auto result = peer.pc->CreateDataChannelOrError(label, &init);
  Writer writer;
  if (!result.ok()) {
    fail(writer, result.error(), out, size);
    return 0;
  }
  std::shared_ptr<Channel> entry = wrap(result.MoveValue(), peer.runtime);
  writeChannel(writer, *entry);
  writer.copy(out, size);
  return entry->id;
}

double send(Channel &channel, Reader &reader, const void *data, size_t length) {
  bool isBinary = reader.flag();
  webrtc::DataBuffer buffer(webrtc::CopyOnWriteBuffer(std::span<const uint8_t>(static_cast<const uint8_t *>(data), length)), isBinary);
  uint32_t id = channel.id;
  uint32_t runtime = channel.observer->runtime();
  channel.channel->SendAsync(std::move(buffer), [id, runtime](webrtc::RTCError error) {
    if (error.ok()) return;
    Writer writer;
    writer.number(kChannelSendFailed).number(id).error(error);
    post(runtime, writer);
  });
  return 1;
}

double generateCertificate(Reader &reader) {
  uint32_t request = static_cast<uint32_t>(reader.number());
  uint32_t runtime = static_cast<uint32_t>(reader.number());
  bool isRsa = reader.flag();
  int modulus = reader.integer();
  double expires = reader.number();
  std::thread([request, runtime, isRsa, modulus, expires] {
    webrtc::KeyParams params = isRsa ? webrtc::KeyParams::RSA(modulus, webrtc::kRsaDefaultExponent) : webrtc::KeyParams::ECDSA(webrtc::EC_NIST_P256);
    std::optional<uint64_t> lifetime;
    if (expires >= 0) lifetime = static_cast<uint64_t>(expires);
    webrtc::scoped_refptr<webrtc::RTCCertificate> certificate = webrtc::RTCCertificateGenerator::GenerateCertificate(params, lifetime);
    Writer writer;
    writer.number(kResult).number(request);
    std::unique_ptr<webrtc::SSLFingerprint> fingerprint =
        certificate != nullptr ? webrtc::SSLFingerprint::CreateFromCertificate(*certificate) : nullptr;
    if (fingerprint == nullptr) {
      writer.flag(false).error(webrtc::RTCError(webrtc::RTCErrorType::OPERATION_ERROR_WITH_DATA, "Failed to generate the certificate."));
    } else {
      std::string value = fingerprint->GetRfc4572Fingerprint();
      std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
      double expiry = static_cast<double>(certificate->Expires());
      writer.flag(true).number(engine().addCertificate(certificate)).number(expiry).string(fingerprint->algorithm).string(value);
    }
    post(runtime, writer);
  }).detach();
  return 1;
}

double run(uint32_t op, Reader &reader, void *out, size_t size, const void *data, size_t length) {
  switch (op) {
    case kCreateTransform: return createTransform(reader);
    case kBindTransform: return bindTransform(reader);
    case kWriteFrame: return writeFrameBack(reader, data, length);
    case kCloneFrame: return cloneFrame(reader);
    case kRetainFrame: return retainFrame(reader);
    case kReadFrame: return readFrame(reader, out, size);
    case kSetFrameData: return setFrameData(reader, data, length);
    case kKeyFrameRequest: return keyFrameRequest(reader);
    case kTransferChannel: return transferChannel(reader, out, size);
    default: break;
  }
  if (op == kCreatePeer) return createPeer(reader, out, size);
  if (op == kGenerateCertificate) return generateCertificate(reader);
  if (op == kCapabilities) return capabilities(reader, out, size);
  if (op == kOutputLevel) return speakerLevel();
  if (op == kLivePeers) return livePeers.load();
  if (op == kSend || op == kCloseChannel || op == kChannelInfo) {
    std::shared_ptr<Channel> channel = engine().channel(static_cast<uint32_t>(reader.number()));
    if (channel == nullptr) return 0;
    if (op == kSend) return send(*channel, reader, data, length);
    if (op == kCloseChannel) {
      channel->channel->Close();
      return 1;
    }
    Writer writer;
    writeChannel(writer, *channel);
    writer.number(static_cast<double>(channel->channel->buffered_amount()));
    writer.copy(out, size);
    return 1;
  }
  uint32_t id = static_cast<uint32_t>(reader.number());
  std::shared_ptr<Peer> peer = engine().peer(id);
  if (peer == nullptr) return op == kGetStats ? closedStats(id, reader) : 0;
  switch (op) {
    case kClosePeer: closePeer(*peer); return 1;
    case kCreateOffer:
    case kCreateAnswer: {
      uint32_t request = static_cast<uint32_t>(reader.number());
      webrtc::PeerConnectionInterface::RTCOfferAnswerOptions options;
      options.ice_restart = reader.flag();
      options.offer_to_receive_audio = reader.integer();
      options.offer_to_receive_video = reader.integer();
      auto observer = webrtc::make_ref_counted<DescriptionObserver>(request, peer->runtime);
      if (op == kCreateOffer)
        peer->pc->CreateOffer(observer.get(), options);
      else
        peer->pc->CreateAnswer(observer.get(), options);
      return 1;
    }
    case kSetLocal: return setDescription(peer, reader, true);
    case kSetRemote: return setDescription(peer, reader, false);
    case kAddCandidate: return addCandidate(peer, reader);
    case kCreateChannel: return createChannel(*peer, reader, out, size);
    case kSetConfiguration: return setConfiguration(*peer, reader, out, size);
    case kRestartIce: peer->pc->RestartIce(); return 1;
    case kGetStats: return getStats(*peer, reader);
    case kCanInsertDtmf:
    case kInsertDtmf: return dtmf(*peer, op, reader);
    case kAddTrack: return addTrack(*peer, reader, out, size);
    case kAddTransceiver: return addTransceiver(*peer, reader, out, size);
    case kRemoveTrack:
    case kReplaceTrack:
    case kSetDirection:
    case kStopTransceiver:
    case kSetVolume: return changeTransceiver(*peer, op, reader, out, size);
    case kSetCodecPreferences:
    case kHeaderExtensions:
    case kSetHeaderExtensions:
    case kSetJitterTarget:
    case kAttachTransform: return rtpOp(*peer, op, reader, out, size);
    case kTransceivers: {
      Writer writer;
      writeTransceivers(writer, *peer);
      writer.copy(out, size);
      return 1;
    }
    case kShouldFireNegotiation:
      return peer->pc->ShouldFireNegotiationNeededEvent(static_cast<uint32_t>(reader.number())) ? 1 : 0;
    default: return 0;
  }
}

}

}

using nativium::webrtc_unit::Engine;

extern "C" __attribute__((visibility("default"))) uint32_t sn_webrtc_init(SnWebRTCWake wake, void *context) {
  static std::once_flag once;
  std::call_once(once, [] { nativium::webrtc_unit::instance = new Engine(); });
  if (!nativium::webrtc_unit::instance->isReady()) return 0;
  return nativium::webrtc_unit::attach(wake, context);
}

extern "C" __attribute__((visibility("default"))) void sn_webrtc_detach(uint32_t channel) {
  nativium::webrtc_unit::detach(channel);
}

extern "C" __attribute__((visibility("default"))) double sn_webrtc_call(uint32_t op, const void *args, size_t args_len, void *out, size_t out_len,
                                 const void *data, size_t data_len) {
  if (nativium::webrtc_unit::instance == nullptr) return 0;
  nativium::webrtc_unit::Reader reader(args, args_len);
  return nativium::webrtc_unit::run(op, reader, out, out_len, data, data_len);
}

extern "C" __attribute__((visibility("default"))) size_t sn_webrtc_poll(uint32_t channel, void *out, size_t out_len) {
  std::shared_ptr<nativium::webrtc_unit::Queue> found = nativium::webrtc_unit::queue(channel);
  return found == nullptr ? 0 : found->poll(out, out_len);
}

extern "C" __attribute__((visibility("default"))) void sn_webrtc_release(uint32_t id) {
  if (nativium::webrtc_unit::instance == nullptr) return;
  nativium::webrtc_unit::instance->release(id);
  nativium::webrtc_unit::releaseFrame(id);
}

extern "C" __attribute__((visibility("default"))) void sn_unit_set_tracks(const void *table) {
  nativium::webrtc_unit::hostTracks.store(static_cast<const SnMediaTracks *>(table));
}
