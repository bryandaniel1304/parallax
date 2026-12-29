/// <reference lib="webworker" />
import { handle } from './handler';
import type { SimRequest } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (ev: MessageEvent<SimRequest>) => handle(ev.data, (msg) => self.postMessage(msg));
