import { one } from "./lib/dom.ts";

export default function peers(root: HTMLElement): void {
  const status = one(root, ".peers-status");
  const connect = async (): Promise<void> => {
    status.textContent = "Connecting…";
    const a = new RTCPeerConnection();
    const b = new RTCPeerConnection();
    a.onicecandidate = (event) => {
      if (event.candidate != null) void b.addIceCandidate(event.candidate);
    };
    b.onicecandidate = (event) => {
      if (event.candidate != null) void a.addIceCandidate(event.candidate);
    };
    b.ondatachannel = (event) => {
      event.channel.addEventListener(
        "message",
        (message: MessageEvent<string>) => {
          status.textContent = `Received: ${message.data}`;
          a.close();
          b.close();
        },
      );
    };
    const channel = a.createDataChannel("lab");
    channel.addEventListener("open", () => channel.send("hello"));
    await a.setLocalDescription();
    await b.setRemoteDescription(
      a.localDescription as RTCSessionDescriptionInit,
    );
    await b.setLocalDescription();
    await a.setRemoteDescription(
      b.localDescription as RTCSessionDescriptionInit,
    );
  };
  one(root, ".peers-connect").addEventListener("click", () => void connect());
}
