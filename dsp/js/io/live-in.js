/** Live input stub — getUserMedia → MediaStreamAudioSourceNode into a bus channel. */
export async function connectLiveIn(ctx, destination, constraints = { audio: true, video: false }) {
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  const src = ctx.createMediaStreamSource(stream);
  src.connect(destination);
  return {
    stream,
    source: src,
    stop() {
      src.disconnect();
      for (const t of stream.getTracks()) t.stop();
    },
  };
}
