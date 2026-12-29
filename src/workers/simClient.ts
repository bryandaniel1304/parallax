import type { DecisionResult, ErrorMsg, MainResult, ProbeMsg, SimRequest, SimResponse, TornadoMsg, WaterfallMsg } from './protocol';

type MainReq = Omit<Extract<SimRequest, { kind: 'main' }>, 'id'>;
type SideReq = Exclude<SimRequest, { kind: 'main' }>;
type SideReqNoId = SideReq extends infer R ? (R extends SimRequest ? Omit<R, 'id'> : never) : never;
type SideResult = DecisionResult | TornadoMsg | WaterfallMsg | ProbeMsg;

interface Transport {
  send(req: SimRequest): void;
  onMessage(cb: (msg: SimResponse) => void): void;
}

function workerTransport(): Transport | null {
  if (typeof Worker === 'undefined') return null;
  try {
    const w = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module', name: 'parallax-sim' });
    return {
      send: (req) => w.postMessage(req),
      onMessage: (cb) => {
        w.onmessage = (ev: MessageEvent<SimResponse>) => cb(ev.data);
      },
    };
  } catch {
    return null;
  }
}

/** Main-thread fallback when Web Workers are unavailable. */
function inlineTransport(): Transport {
  let cb: ((msg: SimResponse) => void) | null = null;
  return {
    send: (req) => {
      void import('./handler').then(({ handle }) => setTimeout(() => handle(req, (m) => cb?.(m)), 0));
    },
    onMessage: (c) => {
      cb = c;
    },
  };
}

/**
 * Coalescing client: at most one main simulation is in flight; while it runs,
 * newer requests replace each other so the worker always computes the latest
 * lever position and never builds a backlog during a fader drag.
 */
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class SimClient {
  private readonly transport: Transport;
  private nextId = 1;
  private inflight = false;
  private sentAt = 0;
  private pending: MainReq | null = null;
  private readonly sideWaiters = new Map<number, { resolve: (r: SideResult) => void; reject: (e: ErrorMsg) => void }>();
  private mainListener: ((r: MainResult) => void) | null = null;
  private mainErrorListener: ((e: ErrorMsg) => void) | null = null;
  readonly usesWorker: boolean;

  constructor() {
    const w = workerTransport();
    this.usesWorker = w !== null;
    this.transport = w ?? inlineTransport();
    this.transport.onMessage((m) => this.receive(m));
  }

  onMain(cb: (r: MainResult) => void, onError: (e: ErrorMsg) => void): void {
    this.mainListener = cb;
    this.mainErrorListener = onError;
  }

  requestMain(req: MainReq): void {
    // Watchdog: a response lost to a crashed or reloaded worker must not stall the instrument.
    if (this.inflight && now() - this.sentAt < 8000) {
      this.pending = req;
      return;
    }
    this.inflight = true;
    this.sentAt = now();
    this.transport.send({ ...req, id: this.nextId++ });
  }

  request(req: SideReqNoId): Promise<SideResult> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.sideWaiters.set(id, { resolve, reject });
      this.transport.send({ ...req, id } as SideReq);
    });
  }

  private receive(m: SimResponse): void {
    if (m.kind === 'main' || (m.kind === 'error' && m.request === 'main')) {
      this.inflight = false;
      if (m.kind === 'main') this.mainListener?.(m);
      else this.mainErrorListener?.(m);
      if (this.pending) {
        const next = this.pending;
        this.pending = null;
        this.requestMain(next);
      }
      return;
    }
    const w = this.sideWaiters.get(m.id);
    if (!w) return;
    this.sideWaiters.delete(m.id);
    if (m.kind === 'error') w.reject(m);
    else w.resolve(m);
  }
}

let client: SimClient | null = null;
export function simClient(): SimClient {
  if (!client) client = new SimClient();
  return client;
}
