import {openWorkerSource, type WorkerSource} from '../core/worker-source.js';
import {SiglusOmv} from '../formats/siglus/omv.js';

export type OmvRequest = {source: WorkerSource} | {index: number};
type DecodedFrame = {index: number} & (
  | {bitmap: ImageBitmap}
  | {pixels: Uint8ClampedArray<ArrayBuffer>}
);
export type OmvReply =
  | {width: number; height: number; duration: number; frameTime: number; firstFrame: DecodedFrame}
  | DecodedFrame
  | {error: string};

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<OmvRequest>) => void;
  postMessage: (reply: OmvReply, transfer?: Transferable[]) => void;
};
let movie: SiglusOmv;
let queue: Promise<void> = Promise.resolve();

async function sendFrame(index: number, reply: (frame: DecodedFrame) => OmvReply): Promise<void> {
  const pixels = await movie.readFrame(index);
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | undefined;
    try {
      bitmap = await createImageBitmap(new ImageData(pixels, movie.width, movie.height), {
        colorSpaceConversion: 'none',
      });
      scope.postMessage(reply({index, bitmap}), [bitmap]);
      return;
    } catch {
      // Keep playback available if the browser cannot build or transfer the bitmap.
      bitmap?.close();
    }
  }
  scope.postMessage(reply({index, pixels}), [pixels.buffer]);
}

scope.onmessage = ({data}) => {
  queue = queue.then(async () => {
    try {
      if ('source' in data) {
        const source = openWorkerSource(data.source);
        movie = await SiglusOmv.open(source);
        const {width, height, frameTime, frames} = movie;
        await sendFrame(0, (firstFrame) => ({width, height, frameTime, duration: frames * frameTime, firstFrame}));
      } else {
        await sendFrame(data.index, (frame) => frame);
      }
    } catch (error) {
      scope.postMessage({error: error instanceof Error ? error.message : String(error)});
    }
  });
};
