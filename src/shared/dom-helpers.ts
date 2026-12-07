/**
 * Strongly-typed `document.getElementById` helper throwing a clear error on missing elements.
 */
export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required element #${id}`);
  }
  return el as T;
}

/**
 * Checks whether an event target lives inside an editable field (unwrapping open shadow roots).
 */
export function isEditableEventTarget(target: EventTarget | null, extraSelectors = ''): boolean {
  if (!target || typeof HTMLElement === 'undefined') {
    return false;
  }
  let current: unknown = target;
  while (
    current instanceof HTMLElement &&
    current.shadowRoot &&
    current.shadowRoot.activeElement instanceof HTMLElement &&
    current.shadowRoot.activeElement !== current
  ) {
    current = current.shadowRoot.activeElement;
  }
  if (!(current instanceof HTMLElement)) {
    return false;
  }
  const tag = current.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (current.isContentEditable) return true;
  const selector = extraSelectors
    ? `[contenteditable="true"], ${extraSelectors}`
    : '[contenteditable="true"]';
  return Boolean(current.closest(selector));
}

export interface TwoStepConfirmHandle {
  clear: () => void;
}

/**
 * Wires an accidental-click-safe two-step confirmation toggle onto a reset/destructive button.
 */
export function wireTwoStepConfirm(
  button: HTMLButtonElement,
  options: {
    defaultText: string;
    confirmText: string;
    timeoutMs?: number;
    onConfirm: () => void;
  },
): TwoStepConfirmHandle {
  const { defaultText, confirmText, timeoutMs = 4000, onConfirm } = options;
  let timerId: number | null = null;

  const clear = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    button.dataset.confirming = 'false';
    button.textContent = defaultText;
  };

  button.addEventListener('click', () => {
    if (button.dataset.confirming !== 'true') {
      button.dataset.confirming = 'true';
      button.textContent = confirmText;
      timerId = window.setTimeout(clear, timeoutMs);
      return;
    }
    clear();
    onConfirm();
  });

  return { clear };
}
