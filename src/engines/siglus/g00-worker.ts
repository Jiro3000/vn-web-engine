import {decodeG00, type G00Resource} from '../../formats/siglus/g00.js';
import {serveWorkerPool} from '../../platform/worker-pool.js';

export type G00WorkerRequest =
  | Uint8Array<ArrayBuffer>
  | Blob
  | {pixels: Uint8ClampedArray<ArrayBuffer>; width: number; height: number};
export type G00WorkerResponse =
  | G00Resource
  | {
      image: ImageBitmap | null;
      pixels?: Uint8ClampedArray<ArrayBuffer>;
    };

serveWorkerPool<G00WorkerRequest, G00WorkerResponse>(async (request) => {
  if (request instanceof Uint8Array) {
    const response = decodeG00(request);
    return {response, transfer: [response.data.buffer]};
  }
  const transfer: Transferable[] = [];
  const raw = request instanceof Blob ? undefined : request;
  let image: ImageBitmap | null = null;
  try {
    image =
      request instanceof Blob
        ? await createImageBitmap(request)
        : await createImageBitmap(new ImageData(request.pixels, request.width, request.height), {
            colorSpaceConversion: 'none',
          });
    transfer.push(image);
  } catch {
    // Return ownership of the pixels even when this worker cannot make a bitmap.
  }
  if (raw) transfer.push(raw.pixels.buffer);
  return {response: {image, pixels: raw?.pixels}, transfer};
});
