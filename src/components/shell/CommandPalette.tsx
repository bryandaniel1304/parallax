import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { tactile } from '../../audio/tactileSound';
import { Kbd } from '../../design/primitives';
import { Icon } from '../../design/icons';
import { BLACK_SWANS } from '../../engine/blackSwans';
import { BASELINE_ID } from '../../engine/types';
import { downloadSnapshot, pickSnapshot } from '../../lib/snapshot';
import { VIEWS, type ViewKey } from '../../store/types';
import { useStore } from '../../store/useStore';
import { WORLD_BUILDERS, WORLD_ORDER } from '../../store/worlds';
import { Modal } from './Modal';

interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keys?: string[];
  icon?: ReactNode;
  run: () => void;
}

const VIEW_ICON: Record<ViewKey, ReactNode> = {
  horizon: <Icon.Horizon />,
  causal: <Icon.Causal />,
  multiverse: <Icon.Multiverse />,
  pulse: <Icon.Pulse />,
  stress: <Icon.Stress />,
};

/** Subsequence match with a bonus for word starts; returns -1 when no match. */
function score(q: string, text: string): number {
  if (!q) return 0;
  const t = text.toLowerCase();
  const direct = t.indexOf(q);
  if (direct >= 0) return 100 - direct + (direct === 0 || t[direct - 1] === ' ' ? 40 : 0);
  let i = 0;
  let s = 0;
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      s += j === 0 || t[j - 1] === ' ' ? 6 : 1;
      i++;
    }
  }
  return i === q.length ? s : -1;
}

export function CommandPalette() {
  const open = useStore((s) => s.paletteOpen);
  const setOpen = useStore((s) => s.openPalette);
  return (
    <Modal open={open} onClose={() => setOpen(false)} label="Command palette" align="top" width="max-w-[560px]">
      <PaletteBody close={() => setOpen(false)} />
    </Modal>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const [q, setQ] = useState('');
  const [cursor, setCursor] = useState(0);
  const s = useStore();

  const commands = useMemo<Command[]>(() => {
    const out: Command[] = [];
    VIEWS.forEach((v, i) => out.push({ id: `view-${v.key}`, group: 'Go to', label: v.label, hint: v.hint, keys: [String(i + 1)], icon: VIEW_ICON[v.key], run: () => s.setView(v.key) }));
    out.push(
      { id: 'decision', group: 'Actions', label: 'Stress-test a decision…', hint: 'Model a purchase, hire or investment', keys: ['⌘', 'J'], icon: <Icon.Bolt />, run: () => s.openDecision(true) },
      { id: 'fork', group: 'Actions', label: 'Fork current scenario', hint: 'New branch from what you are editing', icon: <Icon.Fork />, run: () => s.fork() },
      { id: 'report', group: 'Actions', label: 'Open executive summary', hint: 'Print or save as PDF', icon: <Icon.Report />, run: () => s.openReport(true) },
      { id: 'undo', group: 'Actions', label: 'Undo', keys: ['⌘', 'Z'], icon: <Icon.Undo />, run: () => s.undo() },
      { id: 'redo', group: 'Actions', label: 'Redo', keys: ['⌘', '⇧', 'Z'], icon: <Icon.Redo />, run: () => s.redo() },
      { id: 'export', group: 'Actions', label: 'Export snapshot (JSON)', icon: <Icon.Download />, run: () => downloadSnapshot(s.doc) },
      { id: 'import', group: 'Actions', label: 'Import snapshot…', icon: <Icon.Upload />, run: () => pickSnapshot() },
    );
    const branches = [{ id: BASELINE_ID, name: 'Baseline' }, ...s.doc.branches];
    for (const b of branches) {
      if (b.id !== s.activeBranchId) out.push({ id: `edit-${b.id}`, group: 'Scenarios', label: `Edit ${b.name}`, hint: 'Make it the active scenario', icon: <Icon.Layers />, run: () => s.setActiveBranch(b.id) });
      if (b.id !== s.activeBranchId && b.id !== s.compareBranchId) out.push({ id: `cmp-${b.id}`, group: 'Scenarios', label: `Compare against ${b.name}`, icon: <Icon.Multiverse />, run: () => s.setCompare(b.id) });
    }
    if (s.compareBranchId) out.push({ id: 'cmp-off', group: 'Scenarios', label: 'Stop comparing', icon: <Icon.Close />, run: () => s.setCompare(null) });
    for (const b of BLACK_SWANS) {
      const on = s.swans.includes(b.id);
      out.push({ id: `swan-${b.id}`, group: 'Black swans', label: `${on ? 'Remove' : 'Inject'}: ${b.name}`, hint: b.detail, icon: <Icon.Stress />, run: () => s.toggleSwan(b.id) });
    }
    if (s.swans.length) out.push({ id: 'swan-clear', group: 'Black swans', label: 'Clear all black swans', icon: <Icon.Close />, run: () => s.clearSwans() });
    out.push(
      { id: 'cam-iso', group: 'Camera', label: 'Camera: isometric', icon: <Icon.Horizon />, run: () => (s.setView('horizon'), s.setCamera('isometric')) },
      { id: 'cam-side', group: 'Camera', label: 'Camera: side profile', icon: <Icon.Horizon />, run: () => (s.setView('horizon'), s.setCamera('side')) },
      { id: 'cam-top', group: 'Camera', label: 'Camera: top-down', icon: <Icon.Horizon />, run: () => (s.setView('horizon'), s.setCamera('top')) },
      { id: 'cam-split', group: 'Camera', label: 'Camera: split compare', icon: <Icon.Horizon />, run: () => (s.setView('horizon'), s.setCamera('split')) },
    );
    for (const w of s.workspaces) if (w.id !== s.doc.id) out.push({ id: `ws-${w.id}`, group: 'Workspaces', label: `Open ${w.name}`, icon: <Icon.Layers />, run: () => void s.switchWorkspace(w.id) });
    for (const k of WORLD_ORDER) {
      const w = WORLD_BUILDERS[k]();
      out.push({ id: `new-${k}`, group: 'New workspace', label: `New: ${w.name}`, hint: w.blurb, icon: <Icon.Plus />, run: () => s.createFromWorld(k) });
    }
    out.push(
      { id: 'theme', group: 'Preferences', label: s.theme === 'obsidian' ? 'Switch to Alabaster (light)' : 'Switch to Obsidian (dark)', icon: s.theme === 'obsidian' ? <Icon.Sun /> : <Icon.Moon />, run: () => s.setTheme(s.theme === 'obsidian' ? 'alabaster' : 'obsidian') },
      { id: 'sound', group: 'Preferences', label: s.muted ? 'Turn tactile sound on' : 'Mute tactile sound', icon: s.muted ? <Icon.Sound /> : <Icon.Mute />, run: () => s.setMuted(!s.muted) },
    );
    return out;
  }, [s]);

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    if (!qq) return commands;
    return commands
      .map((c) => ({ c, sc: Math.max(score(qq, c.label), score(qq, `${c.group} ${c.label}`) - 10) }))
      .filter((x) => x.sc >= 0)
      .sort((a, b) => b.sc - a.sc)
      .map((x) => x.c);
  }, [commands, q]);

  const sel = Math.min(cursor, Math.max(0, filtered.length - 1));

  const exec = (c: Command | undefined) => {
    if (!c) return;
    tactile.play('soft');
    close();
    // Let the palette close (and restore focus) before the command opens anything else.
    requestAnimationFrame(() => c.run());
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((sel + 1) % Math.max(1, filtered.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((sel - 1 + filtered.length) % Math.max(1, filtered.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      exec(filtered[sel]);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2.5 px-4 hairline-b">
        <span className="text-ink-3">
          <Icon.Command />
        </span>
        <input
          data-autofocus
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={filtered[sel] ? `cmd-${filtered[sel].id}` : undefined}
          aria-label="Search commands"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setCursor(0);
          }}
          onKeyDown={onKey}
          placeholder="Search views, scenarios, black swans, actions…"
          className="h-12 flex-1 bg-transparent text-[14.5px] text-ink outline-none placeholder:text-ink-3"
        />
        <Kbd>esc</Kbd>
      </div>
      <ul id="palette-list" role="listbox" aria-label="Commands" className="scroll-quiet max-h-[52vh] overflow-y-auto p-1.5">
        {filtered.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-ink-2">No command matches “{q}”.</li>}
        {filtered.map((c, i) => {
          const header = !q && (i === 0 || filtered[i - 1].group !== c.group) ? c.group : null;
          const active = i === sel;
          return (
            <li key={c.id} role="presentation">
              {header && <div className="px-2.5 pb-1 pt-2.5 text-[12px] font-medium text-ink-3">{header}</div>}
              <div
                id={`cmd-${c.id}`}
                role="option"
                aria-selected={active}
                onMouseMove={() => i !== sel && setCursor(i)}
                onClick={() => exec(c)}
                className={`flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 ${active ? 'bg-[var(--line)] text-ink' : 'text-ink-2'}`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${active ? 'text-signal' : 'text-ink-3'}`}>{c.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] text-ink">{c.label}</span>
                  {c.hint && <span className="block truncate text-[12px] text-ink-3">{c.hint}</span>}
                </span>
                {c.keys && (
                  <span className="flex shrink-0 gap-1">
                    {c.keys.map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
