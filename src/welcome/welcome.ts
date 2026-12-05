function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const cmdToggleKey = byId<HTMLElement>('cmdToggleKey');
const cmdIncKey = byId<HTMLElement>('cmdIncKey');
const cmdDecKey = byId<HTMLElement>('cmdDecKey');
const customizeShortcutsBtn = byId<HTMLButtonElement>('customizeShortcutsBtn');

async function loadShortcuts(): Promise<void> {
  try {
    const commands = await chrome.commands?.getAll?.();
    if (!Array.isArray(commands)) return;
    const map = new Map(commands.map((c) => [c.name, c.shortcut || 'Not set']));
    if (map.has('toggle-enabled'))
      cmdToggleKey.textContent = map.get('toggle-enabled') ?? 'Not set';
    if (map.has('increase-wpm')) cmdIncKey.textContent = map.get('increase-wpm') ?? 'Not set';
    if (map.has('decrease-wpm')) cmdDecKey.textContent = map.get('decrease-wpm') ?? 'Not set';
  } catch {
    // Keep default labels if commands API is unavailable
  }
}

customizeShortcutsBtn.addEventListener('click', () => {
  void (async () => {
    try {
      await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
    } catch {
      // Ignore if unsupported
    }
  })();
});

void loadShortcuts();
