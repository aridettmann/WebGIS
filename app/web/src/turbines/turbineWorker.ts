// Web Worker: available land, turbine problems and layout generation off the main thread, so a slow calculation
// never freezes the map or the panel. One worker per open AOI. The logic is in turbineProtocol.ts.
import { createTurbineEngine, type TurbineReply, type TurbineRequest } from './turbineProtocol';

const engine = createTurbineEngine((message: TurbineReply) => (self as unknown as Worker).postMessage(message));

self.onmessage = (event: MessageEvent<TurbineRequest>) => engine.handle(event.data);
