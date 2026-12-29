import Dexie, { type EntityTable } from 'dexie';
import type { WorkspaceDoc } from './types';

interface KV {
  key: string;
  value: string;
}

class ParallaxDB extends Dexie {
  workspaces!: EntityTable<WorkspaceDoc, 'id'>;
  kv!: EntityTable<KV, 'key'>;

  constructor() {
    super('parallax');
    this.version(1).stores({
      workspaces: 'id, updatedAt, world',
      kv: 'key',
    });
  }
}

let instance: ParallaxDB | null = null;
let unavailable = false;

/** Dexie handle, or null when IndexedDB is unavailable (private mode, sandboxed iframes). */
export function db(): ParallaxDB | null {
  if (unavailable) return null;
  if (!instance) {
    try {
      if (typeof indexedDB === 'undefined') {
        unavailable = true;
        return null;
      }
      instance = new ParallaxDB();
    } catch {
      unavailable = true;
      return null;
    }
  }
  return instance;
}

export async function kvGet(key: string): Promise<string | null> {
  try {
    return (await db()?.kv.get(key))?.value ?? null;
  } catch {
    return null;
  }
}

export async function kvSet(key: string, value: string): Promise<void> {
  try {
    await db()?.kv.put({ key, value });
  } catch {
    /* persistence is best-effort */
  }
}

export async function loadAll(): Promise<WorkspaceDoc[]> {
  try {
    return (await db()?.workspaces.orderBy('updatedAt').reverse().toArray()) ?? [];
  } catch {
    unavailable = true;
    return [];
  }
}

export async function saveDoc(doc: WorkspaceDoc): Promise<boolean> {
  try {
    const d = db();
    if (!d) return false;
    await d.workspaces.put(doc);
    return true;
  } catch {
    return false;
  }
}

export async function deleteDoc(id: string): Promise<void> {
  try {
    await db()?.workspaces.delete(id);
  } catch {
    /* ignore */
  }
}
