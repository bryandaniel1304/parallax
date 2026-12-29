import { useState } from 'react';
import { Icon } from '../../design/icons';
import { IconButton, Kbd } from '../../design/primitives';
import { BASELINE_ID } from '../../engine/types';
import { num } from '../../lib/format';
import { downloadSnapshot, pickSnapshot } from '../../lib/snapshot';
import { useScenarioMeta } from '../../store/hooks';
import { useSim } from '../../store/useSim';
import { useStore } from '../../store/useStore';
import { WORLD_BUILDERS, WORLD_ORDER } from '../../store/worlds';
import { Dock } from './Dock';
import { MenuDivider, MenuItem, MenuLabel, Popover } from './Popover';

function Mark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <rect x="1" y="1" width="22" height="22" rx="6" fill="var(--elev)" stroke="var(--line-strong)" />
      <path d="M5 16.5 9 11l3 2.6 6.5-8" fill="none" stroke="var(--signal)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5 19h13.5" stroke="var(--ink-3)" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function WorkspaceMenu() {
  const doc = useStore((s) => s.doc);
  const workspaces = useStore((s) => s.workspaces);
  const switchWorkspace = useStore((s) => s.switchWorkspace);
  const createFromWorld = useStore((s) => s.createFromWorld);
  const deleteWorkspace = useStore((s) => s.deleteWorkspace);
  const renameWorkspace = useStore((s) => s.renameWorkspace);
  const [renaming, setRenaming] = useState(false);

  if (renaming)
    return (
      <input
        autoFocus
        aria-label="Workspace name"
        defaultValue={doc.name}
        className="well h-9 w-44 rounded-lg px-2.5 text-[13px] text-ink outline-none sm:w-56"
        onBlur={(e) => {
          renameWorkspace(e.target.value);
          setRenaming(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setRenaming(false);
        }}
      />
    );

  return (
    <Popover
      label="Workspaces"
      width="w-80"
      trigger={(p) => (
        <button type="button" {...p} className="flex h-9 min-w-0 max-w-[46vw] items-center gap-1.5 rounded-lg px-2 text-[13.5px] font-medium text-ink hover:bg-[var(--line)] sm:max-w-[220px]">
          <span className="truncate">{doc.name}</span>
          <Icon.Chevron size={12} className="shrink-0 text-ink-3" />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Your workspaces</MenuLabel>
          {workspaces.map((w) => (
            <MenuItem
              key={w.id}
              active={w.id === doc.id}
              icon={w.id === doc.id ? <Icon.Check size={13} /> : null}
              hint={WORLD_BUILDERS[w.world]().name.split(' ')[0]}
              onSelect={() => {
                close();
                void switchWorkspace(w.id);
              }}
            >
              {w.name}
            </MenuItem>
          ))}
          <MenuDivider />
          <MenuLabel>New from a starter world</MenuLabel>
          {WORLD_ORDER.map((k) => (
            <MenuItem
              key={k}
              icon={<Icon.Plus size={13} />}
              onSelect={() => {
                close();
                createFromWorld(k);
              }}
            >
              {WORLD_BUILDERS[k]().name}
            </MenuItem>
          ))}
          <MenuDivider />
          <MenuItem
            onSelect={() => {
              close();
              setRenaming(true);
            }}
          >
            Rename this workspace
          </MenuItem>
          <MenuItem
            danger
            icon={<Icon.Trash size={13} />}
            onSelect={() => {
              close();
              if (window.confirm(`Delete “${doc.name}”? This removes it from this browser and cannot be undone.`)) void deleteWorkspace(doc.id);
            }}
          >
            Delete this workspace
          </MenuItem>
        </>
      )}
    </Popover>
  );
}

function ScenarioChip() {
  const meta = useScenarioMeta();
  const doc = useStore((s) => s.doc);
  const activeId = useStore((s) => s.activeBranchId);
  const setActive = useStore((s) => s.setActiveBranch);
  const fork = useStore((s) => s.fork);
  const list = [{ id: BASELINE_ID, name: 'Baseline', color: 'var(--signal)' }, ...doc.branches];
  return (
    <Popover
      label="Scenario being edited"
      width="w-72"
      trigger={(p) => (
        <button type="button" {...p} title="Edits land on this scenario" className="well flex h-8 max-w-[40vw] items-center gap-2 rounded-full pl-2.5 pr-2 text-[12.5px] text-ink-2 hover:text-ink sm:max-w-[200px]">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: meta.a.color, boxShadow: `0 0 8px ${meta.a.color}` }} />
          <span className="truncate">{meta.a.name}</span>
          <Icon.Chevron size={11} className="shrink-0 text-ink-3" />
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuLabel>Edit scenario</MenuLabel>
          {list.map((b) => (
            <MenuItem
              key={b.id}
              active={b.id === activeId}
              icon={<span className="h-2 w-2 rounded-full" style={{ background: b.color }} />}
              hint={b.id === activeId ? 'editing' : undefined}
              onSelect={() => {
                close();
                setActive(b.id);
              }}
            >
              {b.name}
            </MenuItem>
          ))}
          <MenuDivider />
          <MenuItem
            icon={<Icon.Fork size={13} />}
            onSelect={() => {
              close();
              fork();
            }}
          >
            Fork “{meta.a.name}”
          </MenuItem>
        </>
      )}
    </Popover>
  );
}

function SimStatus() {
  const paths = useSim((s) => s.paths);
  const ms = useSim((s) => s.ms);
  const quality = useSim((s) => s.quality);
  const error = useSim((s) => s.error);
  const setView = useStore((s) => s.setView);
  const color = error ? 'var(--crimson)' : quality === 'preview' ? 'var(--amber)' : 'var(--emerald)';
  const text = error ? 'Model error' : paths ? `${num(paths)} paths · ${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms` : 'Simulating…';
  return (
    <button
      type="button"
      onClick={() => error && setView('causal')}
      title={error ?? (quality === 'preview' ? 'Preview quality while you drag; full run on release' : 'Full Monte Carlo run')}
      className={`hidden h-8 items-center gap-2 whitespace-nowrap rounded-full px-2.5 text-[12px] xl:flex ${error ? 'text-crimson hover:bg-[var(--crimson-dim)]' : 'cursor-default text-ink-3'}`}
      aria-live="polite"
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />
      <span className="fig">{text}</span>
    </button>
  );
}

export function Header() {
  const theme = useStore((s) => s.theme);
  const setTheme = useStore((s) => s.setTheme);
  const muted = useStore((s) => s.muted);
  const setMuted = useStore((s) => s.setMuted);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const openPalette = useStore((s) => s.openPalette);
  const openDecision = useStore((s) => s.openDecision);
  const openReport = useStore((s) => s.openReport);
  const doc = useStore((s) => s.doc);

  return (
    <header className="no-print relative z-30 flex h-14 shrink-0 items-center gap-2 px-2 sm:px-3">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <Mark />
        <span className="hidden text-[13px] font-semibold tracking-[0.02em] text-ink md:inline">Parallax</span>
        <span className="mx-1 hidden h-4 w-px bg-[var(--line-strong)] md:block" aria-hidden="true" />
        <WorkspaceMenu />
        <span className="hidden sm:block">
          <ScenarioChip />
        </span>
      </div>

      <div className="hidden lg:block">
        <Dock />
      </div>

      <div className="flex shrink-0 items-center justify-end gap-0.5 lg:flex-1">
        <SimStatus />
        <div className="hidden sm:flex">
          <IconButton label="Undo (⌘Z)" onClick={undo} disabled={!canUndo} className="disabled:opacity-30">
            <Icon.Undo />
          </IconButton>
          <IconButton label="Redo (⌘⇧Z)" onClick={redo} disabled={!canRedo} className="disabled:opacity-30">
            <Icon.Redo />
          </IconButton>
        </div>
        <IconButton label="Stress-test a decision (⌘J)" onClick={() => openDecision(true)} className="2xl:hidden">
          <Icon.Bolt className="text-amber" />
        </IconButton>
        <button type="button" onClick={() => openDecision(true)} className="hidden h-9 items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-[var(--line)] hover:text-ink 2xl:flex">
          <Icon.Bolt size={14} className="text-amber" />
          Stress-test a decision
          <span className="flex gap-0.5">
            <Kbd>⌘</Kbd>
            <Kbd>J</Kbd>
          </span>
        </button>
        <IconButton label="Command palette (⌘K)" onClick={() => openPalette(true)}>
          <Icon.Command />
        </IconButton>
        <div className="hidden sm:flex">
          <IconButton label={muted ? 'Turn tactile sound on' : 'Mute tactile sound'} onClick={() => setMuted(!muted)} aria-pressed={!muted}>
            {muted ? <Icon.Mute /> : <Icon.Sound />}
          </IconButton>
        </div>
        <IconButton label={theme === 'obsidian' ? 'Switch to light theme' : 'Switch to dark theme'} onClick={() => setTheme(theme === 'obsidian' ? 'alabaster' : 'obsidian')}>
          {theme === 'obsidian' ? <Icon.Sun /> : <Icon.Moon />}
        </IconButton>
        <Popover
          label="Workspace file"
          align="right"
          width="w-64"
          trigger={(p) => (
            <IconButton label="Export, import and report" {...p}>
              <Icon.Report />
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuItem
                icon={<Icon.Report size={13} />}
                onSelect={() => {
                  close();
                  openReport(true);
                }}
              >
                Executive summary
              </MenuItem>
              <MenuItem
                icon={<Icon.Download size={13} />}
                onSelect={() => {
                  close();
                  downloadSnapshot(doc);
                }}
              >
                Export snapshot (JSON)
              </MenuItem>
              <MenuItem
                icon={<Icon.Upload size={13} />}
                onSelect={() => {
                  close();
                  pickSnapshot();
                }}
              >
                Import snapshot…
              </MenuItem>
              <MenuItem
                icon={<Icon.Bolt size={13} />}
                onSelect={() => {
                  close();
                  openDecision(true);
                }}
              >
                Stress-test a decision
              </MenuItem>
            </>
          )}
        </Popover>
      </div>
    </header>
  );
}
