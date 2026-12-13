import type {MoviePcm, MovieFrame, MovieStream, MovieInfo, MovieBatch} from './movie-types.js';

/** One decode-worker batch: `next()` until 4 frames past `seek` or the end, with the audio
 * past `seek`. The buffering limit applies only while frames are still missing: interleaving
 * may carry many seconds of audio in the packet that also completes the batch (an ending
 * movie's last 12 s of WMA beside its frames), which is not a stream without video. */
export async function readMovieBatch(
  movie: MovieStream,
  seek: number,
  seeking: (progress: number) => void,
): Promise<{frames: MovieFrame[]; audio: MoviePcm[]; done: boolean}> {
  const frames: MovieFrame[] = [],
    audio: MoviePcm[] = [];
  let update = performance.now(),
    packets = 0,
    done = false,
    infoSeen: MovieInfo | undefined,
    seenFrame = -1;
  // Batches can carry decoded frames or audio before their stream info is
  // known (CriMovie reports info only once every header has arrived, yet an
  // early video packet may already decode). Filtering and trimming need the
  // info rates, so those batches are held and accepted in arrival order as
  // soon as any batch (or the stream itself) supplies it, instead of being
  // dropped.
  const pending: MovieBatch[] = [];
  let pendingSamples = 0;
  const accept = (info: MovieInfo, b: MovieBatch): void => {
    if (b.frames.length) seenFrame = Math.max(seenFrame, b.frames.at(-1)!.index);
    for (const f of b.frames)
      if (
        (f.timestamp ?? f.index / info.frameRate) + (f.duration ?? 1 / info.frameRate) >
        seek
      ) {
        // Decoders return pictures the caller owns, so their planes transfer directly.
        frames.push(f);
      }
    for (const a of b.audio) {
      const at = a.timestamp ?? a.start / info.sampleRate;
      const trim = Math.max(
        0,
        a.timestamp === undefined
          ? Math.floor(seek * info.sampleRate) - a.start
          : Math.floor((seek - at) * info.sampleRate),
      );
      if (trim < a.channels[0]!.length)
        audio.push({
          start: a.start + trim,
          channels: a.channels.map((c) => c.slice(trim)),
          ...(a.timestamp === undefined ? {} : {timestamp: at + trim / info.sampleRate}),
        });
    }
  };
  while (frames.length < 4 && !done) {
    const b = await movie.next();
    done = b.done;
    const info = b.info ?? movie.info;
    if (info) {
      infoSeen = info;
      for (const held of pending) accept(info, held);
      pending.length = 0;
      pendingSamples = 0;
      accept(info, b);
    } else {
      if (b.frames.length) seenFrame = Math.max(seenFrame, b.frames.at(-1)!.index);
      pending.push(b);
      pendingSamples += b.audio.reduce((n, a) => n + (a.channels[0]?.length ?? 0), 0);
    }
    if (
      ++packets > 100000 ||
      (frames.length < 4 &&
        !done &&
        audio.reduce((n, a) => n + a.channels[0]!.length, 0) + pendingSamples > 48000 * 10)
    )
      throw new Error('Movie interleave exceeds buffering limit');
    if (performance.now() - update > 250) {
      // Progress toward the seek target: the frame count for a seek from
      // zero (the only production seek), otherwise the target frame. The
      // last decoded frame is cumulative, so audio-only batches do not
      // reset progress to zero.
      const target = info ? (seek > 0 ? seek * info.frameRate : info.frameCount) : 0;
      seeking(info && target > 0 ? Math.min(1, Math.max(0, seenFrame) / target) : 0);
      update = performance.now();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  if (!infoSeen)
    for (const held of pending) {
      frames.push(...held.frames);
      audio.push(...held.audio);
    }
  return {frames, audio, done};
}
