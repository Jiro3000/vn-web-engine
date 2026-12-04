import {decodeG00, type G00Resource} from '../../formats/siglus/g00.js';
import {serveWorkerPool} from '../../platform/worker-pool.js';

serveWorkerPool<Uint8Array<ArrayBuffer>, G00Resource>((bytes) => {
  const response = decodeG00(bytes);
  return {response, transfer: [response.data.buffer]};
});
