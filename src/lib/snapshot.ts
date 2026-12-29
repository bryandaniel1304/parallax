import { exportDoc } from '../store/docFactory';
import type { WorkspaceDoc } from '../store/types';
import { useStore } from '../store/useStore';

function fileSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
}

/** Download the workspace as a versioned JSON snapshot. */
export function downloadSnapshot(doc: WorkspaceDoc): void {
  const blob = new Blob([JSON.stringify(exportDoc(doc), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileSlug(doc.name)}.parallax.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  useStore.getState().toast('Snapshot exported', 'good');
}

/** Ask for a .json snapshot and import it as a new workspace. */
export function pickSnapshot(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      const parsed: unknown = JSON.parse(await f.text());
      useStore.getState().importSnapshot(parsed);
    } catch {
      useStore.getState().toast('That file is not valid JSON. Export a snapshot from Parallax and try again.', 'bad');
    }
  };
  input.click();
}
