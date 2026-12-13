#include "engine.h"

#include <atomic>
#include <cstring>
#include <deque>
#include <memory>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "api/audio_codecs/builtin_audio_decoder_factory.h"
#include "api/audio_codecs/builtin_audio_encoder_factory.h"
#include "api/create_modular_peer_connection_factory.h"
#include "api/enable_media.h"
#include "api/environment/environment_factory.h"
#include "api/jsep.h"
#include "api/peer_connection_interface.h"
#include "api/dtls_transport_interface.h"
#include "api/sctp_transport_interface.h"
#include "api/units/time_delta.h"
#include "nativium_webrtc_abi.h"
#include "p2p/base/basic_packet_socket_factory.h"
#include "p2p/client/basic_port_allocator.h"
#include "rtc_base/network.h"
#include "rtc_base/thread.h"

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
};

enum Event : uint32_t {
  kResult = 1,
  kChannelMaxMessage = 2,
  kGatheringState = 3,
  kIceConnectionState = 4,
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

const char *iceConnectionName(webrtc::PeerConnectionInterface::IceConnectionState state) {
  using S = webrtc::PeerConnectionInterface::IceConnectionState;
  switch (state) {
    case S::kIceConnectionNew: return "new";
    case S::kIceConnectionChecking: return "checking";
    case S::kIceConnectionConnected: return "connected";
    case S::kIceConnectionCompleted: return "completed";
    case S::kIceConnectionFailed: return "failed";
    case S::kIceConnectionDisconnected: return "disconnected";
    case S::kIceConnectionClosed: return "closed";
    case S::kIceConnectionMax: return "new";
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
  void setWake(SnWebRTCWake wake, void *context) {
    std::lock_guard<std::mutex> lock(mutex_);
    wake_ = wake;
    context_ = context;
  }

  void push(Writer &writer) {
    SnWebRTCWake wake = nullptr;
    void *context = nullptr;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      events_.push_back(writer.take());
      wake = wake_;
      context = context_;
    }
    if (wake != nullptr) wake(context);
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
  SnWebRTCWake wake_ = nullptr;
  void *context_ = nullptr;
};

Queue &queue() {
  static Queue *instance = new Queue();
  return *instance;
}

std::atomic<uint32_t> nextHandle{1};

class ChannelObserver final : public webrtc::DataChannelObserver {
 public:
  ChannelObserver(uint32_t id, webrtc::DataChannelInterface *channel) : id_(id), channel_(channel) {}

  void OnStateChange() override {
    Writer writer;
    writer.number(kChannelState).number(id_).string(channelName(channel_->state()));
    writer.number(channel_->id());
    writer.error(channel_->error());
    queue().push(writer);
  }

  void OnMessage(const webrtc::DataBuffer &buffer) override {
    Writer writer;
    writer.number(kChannelMessage).number(id_).flag(buffer.binary).bytes(buffer.data.cdata(), buffer.size());
    queue().push(writer);
  }

  void OnBufferedAmountChange(uint64_t sent) override {
    Writer writer;
    writer.number(kChannelBuffered).number(id_).number(static_cast<double>(sent));
    queue().push(writer);
  }

  void OnMaxMessageSize(int size) override {
    Writer writer;
    writer.number(kChannelMaxMessage).number(id_).number(size);
    queue().push(writer);
  }

  bool IsOkToCallOnTheNetworkThread() override { return true; }

 private:
  uint32_t id_;
  webrtc::DataChannelInterface *channel_;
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
  explicit TransportObserver(uint32_t peer) : peer_(peer) {}

  void OnStateChange(webrtc::SctpTransportInformation info) override {
    Writer writer;
    writer.number(kSctpState).number(peer_).string(sctpName(info.state()));
    writer.number(info.MaxMessageSize().value_or(-1)).number(info.MaxChannels().value_or(-1));
    queue().push(writer);
  }

 private:
  uint32_t peer_;
};

class DtlsObserver final : public webrtc::DtlsTransportObserverInterface {
 public:
  explicit DtlsObserver(uint32_t peer) : peer_(peer) {}

  void OnStateChange(webrtc::DtlsTransportInformation info) override {
    Writer writer;
    writer.number(kDtlsState).number(peer_).string(dtlsName(info.state()));
    queue().push(writer);
  }

  void OnError(webrtc::RTCError) override {}

 private:
  uint32_t peer_;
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

class PeerObserver final : public webrtc::PeerConnectionObserver {
 public:
  explicit PeerObserver(uint32_t id) : id_(id) {}

  void attach(webrtc::PeerConnectionInterface *pc) { pc_ = pc; }

  void OnSignalingChange(webrtc::PeerConnectionInterface::SignalingState) override {}

  void OnDataChannel(webrtc::scoped_refptr<webrtc::DataChannelInterface> channel) override;

  void OnNegotiationNeededEvent(uint32_t event) override {
    Writer writer;
    writer.number(kNegotiationNeeded).number(id_).number(event);
    queue().push(writer);
  }

  void OnStandardizedIceConnectionChange(webrtc::PeerConnectionInterface::IceConnectionState state) override {
    Writer writer;
    writer.number(kIceConnectionState).number(id_).string(iceConnectionName(state));
    queue().push(writer);
  }

  void OnConnectionChange(webrtc::PeerConnectionInterface::PeerConnectionState state) override {
    Writer writer;
    writer.number(kConnectionState).number(id_).string(connectionName(state));
    queue().push(writer);
  }

  void OnIceGatheringChange(webrtc::PeerConnectionInterface::IceGatheringState state) override {
    Writer writer;
    writer.number(kGatheringState).number(id_).string(gatheringName(state));
    queue().push(writer);
  }

  void OnIceCandidate(const webrtc::IceCandidate *candidate) override {
    Writer writer;
    writer.number(kCandidate).number(id_).string(candidate->ToString()).string(candidate->sdp_mid());
    writer.number(candidate->sdp_mline_index()).string(candidate->candidate().username());
    writer.string(candidate->server_url());
    writeDescriptions(writer, *pc_);
    queue().push(writer);
  }

  void OnIceCandidateError(const std::string &address, int port, const std::string &url, int code,
                           const std::string &text) override {
    Writer writer;
    writer.number(kCandidateError).number(id_).string(address).number(port).string(url).number(code).string(text);
    queue().push(writer);
  }

 private:
  uint32_t id_;
  webrtc::PeerConnectionInterface *pc_ = nullptr;
};

struct Peer {
  uint32_t id;
  std::unique_ptr<PeerObserver> observer;
  webrtc::scoped_refptr<webrtc::PeerConnectionInterface> pc;
  webrtc::scoped_refptr<webrtc::SctpTransportInterface> sctp;
  std::unique_ptr<TransportObserver> sctpObserver;
  webrtc::scoped_refptr<webrtc::DtlsTransportInterface> dtls;
  std::unique_ptr<DtlsObserver> dtlsObserver;

  ~Peer();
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
    }
  }

  std::unique_ptr<webrtc::PortAllocator> allocator() {
    auto allocator = std::make_unique<webrtc::BasicPortAllocator>(*env_, networkManager_.get(), socketFactory_.get());
    allocator->set_flags(0);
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
};

Engine *instance = nullptr;

Peer::~Peer() {
  if (sctp != nullptr || dtls != nullptr)
    instance->network()->BlockingCall([this] {
      if (sctp != nullptr) sctp->UnregisterObserver();
      if (dtls != nullptr) dtls->UnregisterObserver();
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

std::shared_ptr<Channel> wrap(webrtc::scoped_refptr<webrtc::DataChannelInterface> channel) {
  auto entry = std::make_shared<Channel>();
  entry->id = nextHandle++;
  entry->channel = std::move(channel);
  entry->observer = std::make_unique<ChannelObserver>(entry->id, entry->channel.get());
  engine().add(entry);
  entry->channel->RegisterObserver(entry->observer.get());
  if (entry->channel->state() != webrtc::DataChannelInterface::kConnecting) entry->observer->OnStateChange();
  return entry;
}

void PeerObserver::OnDataChannel(webrtc::scoped_refptr<webrtc::DataChannelInterface> channel) {
  std::shared_ptr<Channel> entry = wrap(std::move(channel));
  Writer writer;
  writer.number(kDataChannel).number(id_);
  writeChannel(writer, *entry);
  queue().push(writer);
}

void writeTransports(Writer &writer, Peer &peer) {
  webrtc::scoped_refptr<webrtc::SctpTransportInterface> sctp = peer.pc->GetSctpTransport();
  if (sctp == nullptr) {
    writer.flag(false);
    return;
  }
  if (peer.sctp != sctp) {
    if (peer.sctp != nullptr) peer.sctp->UnregisterObserver();
    if (peer.dtls != nullptr) peer.dtls->UnregisterObserver();
    peer.sctp = sctp;
    peer.sctpObserver = std::make_unique<TransportObserver>(peer.id);
    peer.dtls = sctp->dtls_transport();
    peer.dtlsObserver = std::make_unique<DtlsObserver>(peer.id);
    engine().network()->BlockingCall([&] {
      peer.sctp->RegisterObserver(peer.sctpObserver.get());
      if (peer.dtls != nullptr) peer.dtls->RegisterObserver(peer.dtlsObserver.get());
    });
  }
  webrtc::SctpTransportInformation info = sctp->Information();
  writer.flag(true).string(sctpName(info.state()));
  writer.number(info.MaxMessageSize().value_or(-1)).number(info.MaxChannels().value_or(-1));
  webrtc::DtlsTransportInformation dtls = peer.dtls != nullptr ? peer.dtls->Information()
                                                               : webrtc::DtlsTransportInformation();
  writer.string(dtlsName(dtls.state()));
}

void writeState(Writer &writer, Peer &peer) {
  webrtc::PeerConnectionInterface &pc = *peer.pc;
  writer.string(signalingName(pc.signaling_state()));
  writeDescriptions(writer, pc);
  writeTransports(writer, peer);
}

class DescriptionObserver : public webrtc::CreateSessionDescriptionObserver {
 public:
  explicit DescriptionObserver(uint32_t request) : request_(request) {}

  void OnSuccess(webrtc::SessionDescriptionInterface *description) override {
    std::unique_ptr<webrtc::SessionDescriptionInterface> owned(description);
    Writer writer;
    writer.number(kResult).number(request_).flag(true);
    writeDescription(writer, owned.get());
    queue().push(writer);
  }

  void OnFailure(webrtc::RTCError error) override {
    Writer writer;
    writer.number(kResult).number(request_).flag(false).error(error);
    queue().push(writer);
  }

 private:
  uint32_t request_;
};

void completeSet(uint32_t request, const std::weak_ptr<Peer> &weak, const webrtc::RTCError &error) {
  Writer writer;
  writer.number(kResult).number(request).flag(error.ok());
  if (!error.ok()) writer.error(error);
  std::shared_ptr<Peer> peer = weak.lock();
  if (error.ok() && peer != nullptr) writeState(writer, *peer);
  queue().push(writer);
}

class SetLocalObserver : public webrtc::SetLocalDescriptionObserverInterface {
 public:
  SetLocalObserver(uint32_t request, std::weak_ptr<Peer> peer) : request_(request), peer_(std::move(peer)) {}

  void OnSetLocalDescriptionComplete(webrtc::RTCError error) override { completeSet(request_, peer_, error); }

 private:
  uint32_t request_;
  std::weak_ptr<Peer> peer_;
};

class SetRemoteObserver : public webrtc::SetRemoteDescriptionObserverInterface {
 public:
  SetRemoteObserver(uint32_t request, std::weak_ptr<Peer> peer) : request_(request), peer_(std::move(peer)) {}

  void OnSetRemoteDescriptionComplete(webrtc::RTCError error) override { completeSet(request_, peer_, error); }

 private:
  uint32_t request_;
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
  webrtc::PeerConnectionInterface::RTCConfiguration config;
  readConfiguration(reader, config);
  auto peer = std::make_shared<Peer>();
  peer->id = nextHandle++;
  peer->observer = std::make_unique<PeerObserver>(peer->id);
  webrtc::PeerConnectionDependencies deps(peer->observer.get());
  deps.allocator = engine().allocator();
  auto result = engine().factory()->CreatePeerConnectionOrError(config, std::move(deps));
  if (!result.ok()) {
    Writer writer;
    fail(writer, result.error(), out, size);
    return 0;
  }
  peer->pc = result.MoveValue();
  peer->observer->attach(peer->pc.get());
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

void fireResult(uint32_t request, const webrtc::RTCError &error) {
  Writer writer;
  writer.number(kResult).number(request).flag(false).error(error);
  queue().push(writer);
}

double setDescription(std::shared_ptr<Peer> peer, Reader &reader, bool isLocal) {
  uint32_t request = static_cast<uint32_t>(reader.number());
  bool isImplicit = reader.flag();
  std::string type = reader.string();
  std::string sdp = reader.string();
  if (isLocal && isImplicit) {
    peer->pc->SetLocalDescription(webrtc::make_ref_counted<SetLocalObserver>(request, peer));
    return 1;
  }
  webrtc::RTCError error;
  std::unique_ptr<webrtc::SessionDescriptionInterface> parsed = description(type, sdp, isLocal, error);
  if (parsed == nullptr) {
    fireResult(request, error);
    return 1;
  }
  if (isLocal)
    peer->pc->SetLocalDescription(std::move(parsed), webrtc::make_ref_counted<SetLocalObserver>(request, peer));
  else
    peer->pc->SetRemoteDescription(std::move(parsed), webrtc::make_ref_counted<SetRemoteObserver>(request, peer));
  return 1;
}

double addCandidate(std::shared_ptr<Peer> peer, Reader &reader) {
  uint32_t request = static_cast<uint32_t>(reader.number());
  std::string candidate = reader.string();
  std::string mid = reader.string();
  int index = reader.integer();
  std::unique_ptr<webrtc::IceCandidate> parsed(webrtc::CreateIceCandidate(mid, index, candidate, nullptr));
  std::weak_ptr<Peer> weak = peer;
  peer->pc->AddIceCandidate(std::move(parsed), [request, weak](webrtc::RTCError error) {
    Writer writer;
    writer.number(kResult).number(request).flag(error.ok());
    if (!error.ok()) writer.error(error);
    std::shared_ptr<Peer> peer = weak.lock();
    if (peer != nullptr) writeState(writer, *peer);
    queue().push(writer);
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
  std::shared_ptr<Channel> entry = wrap(result.MoveValue());
  writeChannel(writer, *entry);
  writer.copy(out, size);
  return entry->id;
}

double send(Channel &channel, Reader &reader, const void *data, size_t length) {
  bool isBinary = reader.flag();
  webrtc::DataBuffer buffer(webrtc::CopyOnWriteBuffer(std::span<const uint8_t>(static_cast<const uint8_t *>(data), length)), isBinary);
  uint32_t id = channel.id;
  channel.channel->SendAsync(std::move(buffer), [id](webrtc::RTCError error) {
    if (error.ok()) return;
    Writer writer;
    writer.number(kChannelSendFailed).number(id).error(error);
    queue().push(writer);
  });
  return 1;
}

double run(uint32_t op, Reader &reader, void *out, size_t size, const void *data, size_t length) {
  if (op == kCreatePeer) return createPeer(reader, out, size);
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
  std::shared_ptr<Peer> peer = engine().peer(static_cast<uint32_t>(reader.number()));
  if (peer == nullptr) return 0;
  switch (op) {
    case kClosePeer: peer->pc->Close(); return 1;
    case kCreateOffer:
    case kCreateAnswer: {
      uint32_t request = static_cast<uint32_t>(reader.number());
      webrtc::PeerConnectionInterface::RTCOfferAnswerOptions options;
      options.ice_restart = reader.flag();
      options.offer_to_receive_audio = reader.integer();
      options.offer_to_receive_video = reader.integer();
      auto observer = webrtc::make_ref_counted<DescriptionObserver>(request);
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
    case kShouldFireNegotiation:
      return peer->pc->ShouldFireNegotiationNeededEvent(static_cast<uint32_t>(reader.number())) ? 1 : 0;
    default: return 0;
  }
}

}

}

using nativium::webrtc_unit::Engine;

extern "C" __attribute__((visibility("default"))) uint8_t sn_webrtc_init(SnWebRTCWake wake, void *context) {
  static std::once_flag once;
  std::call_once(once, [] { nativium::webrtc_unit::instance = new Engine(); });
  nativium::webrtc_unit::queue().setWake(wake, context);
  return nativium::webrtc_unit::instance->isReady() ? 1 : 0;
}

extern "C" __attribute__((visibility("default"))) double sn_webrtc_call(uint32_t op, const void *args, size_t args_len, void *out, size_t out_len,
                                 const void *data, size_t data_len) {
  if (nativium::webrtc_unit::instance == nullptr) return 0;
  nativium::webrtc_unit::Reader reader(args, args_len);
  return nativium::webrtc_unit::run(op, reader, out, out_len, data, data_len);
}

extern "C" __attribute__((visibility("default"))) size_t sn_webrtc_poll(void *out, size_t out_len) { return nativium::webrtc_unit::queue().poll(out, out_len); }

extern "C" __attribute__((visibility("default"))) void sn_webrtc_release(uint32_t id) {
  if (nativium::webrtc_unit::instance != nullptr) nativium::webrtc_unit::instance->release(id);
}
