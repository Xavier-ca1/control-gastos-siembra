// ==================== ACCESIBILIDAD Y VALIDACIÓN DIFERIDA ====================
const liveAnnouncer = document.createElement('div');
liveAnnouncer.setAttribute('aria-live', 'polite');
liveAnnouncer.classList.add('visually-hidden');
document.body.append(liveAnnouncer);

let announceTimer = null;
let announcedField = null;
const flaggedFields = new WeakSet();
const announcedFields = new WeakSet();
const dirtyState = new WeakMap();

function linkError(el, shown) {
  const errorId = el.dataset.error;
  if (!errorId) return;
  const ids = (el.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute('aria-describedby', ids.join(' '));
  else el.removeAttribute('aria-describedby');
}

function spokenText(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
  copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
    n.replaceWith(`${n.getAttribute('aria-label')}: `);
  });
  return copy.textContent.replace(/\s+/g, ' ').trim();
}

function announceFieldError(el) {
  const errorEl = document.getElementById(el.dataset.error);
  if (!errorEl) return;
  const label = el.labels?.[0] ? `${spokenText(el.labels[0])}: ` : '';
  clearTimeout(announceTimer);
  liveAnnouncer.textContent = '';
  announcedField = el;
  announceTimer = setTimeout(() => {
    liveAnnouncer.textContent = label + spokenText(errorEl);
  }, 450);
}

export function syncAria(el, announce = false) {
  if (!el || !el.matches || !el.matches('input, select, textarea')) return;
  if (el.type === 'hidden') return;
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const invalid = supportsUserInvalid
    ? el.matches(':user-invalid')
    : el.classList.contains('user-invalid-fallback');

  if (invalid) {
    if (announce && !announcedFields.has(el)) {
      announceFieldError(el);
      announcedFields.add(el);
    }
    el.setAttribute('aria-invalid', 'true');
    linkError(el, true);
    flaggedFields.add(el);
  } else if (flaggedFields.has(el) || el.getAttribute('aria-invalid') !== 'true') {
    el.setAttribute('aria-invalid', 'false');
    linkError(el, false);
    flaggedFields.delete(el);
    announcedFields.delete(el);
    if (announcedField === el) {
      clearTimeout(announceTimer);
      liveAnnouncer.textContent = '';
    }
  }
}

export function setupDeferredValidation() {
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');

  document.querySelectorAll('input, select, textarea').forEach((el) => {
    if (el.type !== 'hidden') el.setAttribute('aria-invalid', 'false');
  });

  const updateFallback = (input) => {
    if (supportsUserInvalid || !input.checkValidity || input.type === 'hidden') return;
    const isValid = input.validity.valid;
    input.classList.toggle('user-invalid-fallback', !isValid);
    input.classList.toggle('user-valid-fallback', isValid);
  };

  document.addEventListener(
    'blur',
    (e) => {
      const el = e.target;
      if (!el.matches?.('input, select, textarea') || el.type === 'hidden') return;
      if (!supportsUserInvalid) {
        const st = dirtyState.get(el) || { interacted: false, blurred: false };
        st.blurred = true;
        dirtyState.set(el, st);
        if (st.interacted) updateFallback(el);
      }
      syncAria(el, true);
    },
    true
  );

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.matches?.('input, select, textarea') || el.type === 'hidden') return;
    if (!supportsUserInvalid) {
      const st = dirtyState.get(el) || { interacted: false, blurred: false };
      st.interacted = true;
      dirtyState.set(el, st);
      if (st.blurred) updateFallback(el);
    }
    if (el.hasAttribute('aria-invalid')) syncAria(el, false);
  });

  document.addEventListener(
    'change',
    (e) => {
      const el = e.target;
      if (!el.matches?.('input, select, textarea') || el.type === 'hidden') return;
      if (!supportsUserInvalid) {
        const st = dirtyState.get(el) || { interacted: false, blurred: false };
        st.interacted = true;
        dirtyState.set(el, st);
        if (st.blurred) updateFallback(el);
      }
      syncAria(el, true);
    },
    true
  );

  document.addEventListener(
    'invalid',
    (e) => {
      const el = e.target;
      if (!supportsUserInvalid && el.matches?.('input, select, textarea')) {
        dirtyState.set(el, { interacted: true, blurred: true });
        updateFallback(el);
      }
      announcedFields.add(el);
      syncAria(el, false);
    },
    true
  );

  document.addEventListener(
    'reset',
    (e) => {
      const controls = e.target?.elements || [];
      for (const control of controls) {
        dirtyState.delete(control);
        control.classList?.remove('user-invalid-fallback', 'user-valid-fallback');
        if (control.matches?.('input, select, textarea') && control.type !== 'hidden') {
          control.setCustomValidity('');
          control.setAttribute('aria-invalid', 'false');
          linkError(control, false);
          flaggedFields.delete(control);
          announcedFields.delete(control);
        }
      }
      setTimeout(() => {
        for (const control of controls) syncAria(control, false);
      });
    },
    true
  );
}

export function resetFormValidation(formEl) {
  formEl.querySelectorAll('input, select, textarea').forEach((el) => {
    if (el.type === 'hidden') return;
    dirtyState.delete(el);
    el.setCustomValidity('');
    el.classList.remove('user-invalid-fallback', 'user-valid-fallback');
    el.setAttribute('aria-invalid', 'false');
    linkError(el, false);
    flaggedFields.delete(el);
    announcedFields.delete(el);
  });
}

// ==================== NOTIFICACIONES (TOAST Y BANNERS) ====================
let toastTimeout = null;
export function showToast(message) {
  const toastEl = document.getElementById('toast');
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.hidden = true;
  }, 3400);
}

export function showErrorBanner(message) {
  const banner = document.getElementById('error-banner');
  document.getElementById('error-banner-text').textContent = message;
  banner.hidden = false;
}

export function hideErrorBanner() {
  document.getElementById('error-banner').hidden = true;
}

export function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}