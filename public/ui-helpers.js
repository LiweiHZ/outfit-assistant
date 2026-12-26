export const CATEGORY_LABELS = {
  all: 'Todas',
  parte_superior: 'Partes superiores',
  parte_inferior: 'Pantalones y faldas',
  vestido_enterizo: 'Vestidos',
  abrigo_chaqueta: 'Abrigos y chaquetas',
  calzado: 'Calzado',
  accesorio: 'Accesorios',
};

export const CATEGORY_SHORT_LABELS = {
  parte_superior: 'Superior',
  parte_inferior: 'Inferior',
  vestido_enterizo: 'Vestido',
  abrigo_chaqueta: 'Exterior',
  calzado: 'Calzado',
  accesorio: 'Accesorio',
};

export const FORMALITY_LABELS = {
  informal: 'Informal',
  casual_elegante: 'Casual elegante',
  smart_casual: 'Smart casual',
  formal: 'Formal',
  deportivo: 'Deportivo',
};

export const SEASON_LABELS = {
  primavera: 'Primavera',
  verano: 'Verano',
  otoño: 'Otoño',
  invierno: 'Invierno',
};

export const PRESENTATION_LABELS = {
  flatlay: 'En plano',
  folded: 'Doblada',
  mannequin: 'Maniquí invisible',
};

export function announceSR(message) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
    return;
  }
  const region = document.getElementById('sr-announcer');
  if (!region) return;
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

// Popover manual toast notifications (suppressed while a modal dialog is open)
let toastCounter = 0;
export function showToast(message, type = 'info', durationMs = 4200) {
  if (document.querySelector('dialog[open]')) {
    announceSR(message);
    return;
  }
  const region = document.getElementById('toast-region');
  if (!region) return;

  toastCounter += 1;
  const toastId = `toast-${toastCounter}`;
  const el = document.createElement('div');
  el.id = toastId;
  el.setAttribute('popover', 'manual');
  el.className = `toast-item is-${type}`;

  const text = document.createElement('span');
  text.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('popovertarget', toastId);
  closeBtn.setAttribute('popovertargetaction', 'hide');
  closeBtn.setAttribute('aria-label', 'Cerrar notificación');
  closeBtn.textContent = '×';

  el.append(text, closeBtn);
  region.append(el);

  try {
    if (typeof el.showPopover === 'function') {
      el.showPopover();
    } else {
      el.classList.add(':popover-open');
    }
  } catch {
    el.classList.add(':popover-open');
  }

  announceSR(message);

  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    if (el.matches(':focus-within')) {
      timer = setTimeout(dismiss, 1800);
      return;
    }
    try {
      if (typeof el.hidePopover === 'function' && el.matches(':popover-open')) {
        el.hidePopover();
      }
    } catch {
      el.classList.remove(':popover-open');
    }
    setTimeout(() => el.remove(), 260);
  };

  closeBtn.addEventListener('click', () => {
    clearTimeout(timer);
    el.classList.remove(':popover-open');
    setTimeout(() => el.remove(), 260);
  });

  if (durationMs > 0) {
    timer = setTimeout(dismiss, durationMs);
  }
}

// Accessible copy-button controller (Invoker Commands + fallback + VoiceOver dedup)
const copyTimers = new WeakMap();
let lastCopyMessage = '';

function legacyCopy(text) {
  const prevFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    prevFocus?.focus?.({ preventScroll: true });
  }
}

function reportCopy(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');

  let message = ok ? 'Copiado' : 'Error al copiar';
  if (message === lastCopyMessage) message += '\u00A0';
  lastCopyMessage = message;

  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  requestAnimationFrame(() => {
    if (tip) tip.textContent = message;
  });

  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000)
  );
}

async function performCopy(button, target) {
  const text = target.matches('input, textarea') ? target.value : target.innerText.trim();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    reportCopy(button, true);
  } catch {
    if (legacyCopy(text)) {
      reportCopy(button, true);
    } else {
      reportCopy(button, false);
    }
  }
}

export function initCopyButtons() {
  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      (event) => {
        if (event.command === '--copy' && event.source && event.target) {
          performCopy(event.source, event.target);
        }
      },
      true
    );
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const button = event.target.closest('button[command="--copy"]');
      if (!button) return;
      const target = document.getElementById(button.getAttribute('commandfor'));
      if (target) performCopy(button, target);
    });
  }
}

// Fallback for <dialog closedby="any"> where unsupported (e.g. Safari)
export function initDialogFallbacks() {
  const isOutside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };

  if (!('closedBy' in HTMLDialogElement.prototype)) {
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) dialog.close();
      });
    }
  }

  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('close', () => {
      // Clear stale returnValue after readers have had their chance
      setTimeout(() => {
        if (!dialog.open) dialog.returnValue = '';
      }, 0);
    });
  }
}
