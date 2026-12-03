// Web Worker: available land, turbine problems and layout generation off the main thread, so a slow calculation
// never freezes the map or the panel. One worker per open AOI. The logic is in turbineProtocol.ts.
import { takeEpsg } from '../projection';
import { createTurbineEngine, type TurbineReply, type TurbineRequest } from './turbineProtocol';

const engine = createTurbineEngine((message: TurbineReply) => (self as unknown as Worker).postMessage(message));

// Each message carries the open AOI's MGA zone (projection.ts; one worker per open AOI, so it does not change).
self.onmessage = (event: MessageEvent<TurbineRequest>) => {
  takeEpsg(event.data);
  engine.handle(event.data);
};
