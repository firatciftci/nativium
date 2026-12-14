<script lang="ts">
  import Button from "#lib/components/ui/button.svelte";

  let status = $state("Not connected");

  async function connect(): Promise<void> {
    status = "Connecting…";
    const a = new RTCPeerConnection();
    const b = new RTCPeerConnection();
    a.onicecandidate = (event) => {
      if (event.candidate != null) void b.addIceCandidate(event.candidate);
    };
    b.onicecandidate = (event) => {
      if (event.candidate != null) void a.addIceCandidate(event.candidate);
    };
    b.ondatachannel = (event) => {
      event.channel.onmessage = (message: MessageEvent<string>) => {
        status = `Received: ${message.data}`;
        a.close();
        b.close();
      };
    };
    const channel = a.createDataChannel("lab");
    channel.onopen = () => channel.send("hello");
    await a.setLocalDescription();
    await b.setRemoteDescription(
      a.localDescription as RTCSessionDescriptionInit,
    );
    await b.setLocalDescription();
    await a.setRemoteDescription(
      b.localDescription as RTCSessionDescriptionInit,
    );
  }
</script>

<section class="peers flex flex-col gap-3 rounded-lg border border-border p-4">
  <h2 class="font-medium">Data channel</h2>
  <p class="text-sm text-muted-foreground">
    Connect two peers in this app and send a message over a WebRTC data channel.
  </p>
  <Button class="peers-connect self-start" onclick={connect}>Connect</Button>
  <p class="peers-status text-sm text-muted-foreground">{status}</p>
</section>
