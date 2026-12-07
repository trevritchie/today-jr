import { getExt, openOptionsPage, openShortcutSettings } from '../shared/browser-api';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const cmdToggleKey = byId<HTMLElement>('cmdToggleKey');
const cmdIncKey = byId<HTMLElement>('cmdIncKey');
const cmdDecKey = byId<HTMLElement>('cmdDecKey');
const cmdRecapKey = byId<HTMLElement>('cmdRecapKey');
const customizeShortcutsBtn = byId<HTMLButtonElement>('customizeShortcutsBtn');
const openOptionsBtn = byId<HTMLButtonElement>('openOptionsBtn');

async function loadShortcuts(): Promise<void> {
  try {
    const commands = await getExt().commands?.getAll?.();
    if (!Array.isArray(commands)) return;
    const map = new Map(commands.map((c) => [c.name, c.shortcut || 'Not set']));
    if (map.has('toggle-enabled'))
      cmdToggleKey.textContent = map.get('toggle-enabled') ?? 'Not set';
    if (map.has('increase-wpm')) cmdIncKey.textContent = map.get('increase-wpm') ?? 'Not set';
    if (map.has('decrease-wpm')) cmdDecKey.textContent = map.get('decrease-wpm') ?? 'Not set';
    if (map.has('slow-recap')) cmdRecapKey.textContent = map.get('slow-recap') ?? 'Not set';
  } catch {
    // Keep default labels if commands API is unavailable
  }
}

customizeShortcutsBtn.addEventListener('click', () => {
  void (async () => {
    try {
      await openShortcutSettings();
    } catch {
      // Ignore if unsupported
    }
  })();
});

openOptionsBtn.addEventListener('click', () => {
  void (async () => {
    try {
      await openOptionsPage();
    } catch {
      // Ignore if unsupported
    }
  })();
});

void loadShortcuts();
