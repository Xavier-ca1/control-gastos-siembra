// ==================== CONFIGURACIÓN DE SUPABASE ====================
const SUPABASE_URL = '[https://shfxzpcdgnjtgmhebvhz.supabase.co](https://shfxzpcdgnjtgmhebvhz.supabase.co)';
const SUPABASE_KEY = 'sb_publishable_8a4vIO8hYEggldpp-aYJAQ_bPEUSVIO';

const DEFAULT_BASE_LOTES = ['Lote 1', 'Lote 2', 'Lote 3'];
const STORAGE_CACHE_KEY = 'cgs_cache_v1';
const STORAGE_QUEUE_KEY = 'cgs_queue_v1';
const STORAGE_CUSTOM_LOTES_KEY = 'cgs_custom_lotes_v1';
const STORAGE_HIDDEN_LOTES_KEY = 'cgs_hidden_lotes_v1';

const supabaseClient = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

// ==================== ESTADO EN MEMORIA ====================
const state = {
  siembras: [],
  gastos: [],
  queue: [],
  customLotes: [],
  hiddenBaseLotes: [],
  lastSyncAt: null,
  activeTab: 'inicio',
  selectedLoteForExpense: '',
  filterLote: 'Todos',
  filterEstado: 'Todas',
  expandedSiembras: new Set(),
  isSyncing: false
};

// ==================== UTILIDADES DE FECHA Y FORMATO ====================
function getLocalTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatLocalDate(isoDate) {
  if (!isoDate || typeof isoDate !== 'string') return '—';
  const parts = isoDate.split('T')[0].split('-');
  if (parts.length !== 3) return isoDate;
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(date.getTime())) return isoDate;
  return new Intl.DateTimeFormat('es-PE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(date);
}

const currencyFormatter = new Intl.NumberFormat('es-PE', {
  style: 'currency',
  currency: 'PEN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

function formatMoney(amount) {
  const value = Number(amount);
  return currencyFormatter.format(Number.isFinite(value) ? value : 0);
}

function parseDecimalAmount(rawValue) {
  if (typeof rawValue !== 'string') return NaN;
  const normalized = rawValue.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : NaN;
}

function generateTempId(prefix = 'temp') {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return `${prefix}_${window.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function isNetworkError(err) {
  if (!navigator.onLine) return true;
  if (!err) return false;
  const msg = String(err.message || err.details || err).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch') ||
    msg.includes('offline') ||
    msg.includes('timeout')
  );
}

// ==================== GESTIÓN DINÁMICA DE LOTES ====================
function getAllLotes() {
  const seenLower = new Set();
  const hiddenLower = new Set(state.hiddenBaseLotes.map((l) => l.toLowerCase()));
  const result = [];

  const addUnique = (name) => {
    if (typeof name !== 'string') return;
    const clean = name.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    result.push(clean);
  };

  DEFAULT_BASE_LOTES.forEach((base) => {
    if (!hiddenLower.has(base.toLowerCase())) {
      addUnique(base);
    }
  });
  state.customLotes.forEach(addUnique);
  state.siembras.forEach((s) => addUnique(s.lote));

  return result;
}

function addCustomLote(rawName) {
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) {
    throw new Error('Ingresa un nombre válido para el lote.');
  }

  const existing = getAllLotes();
  const duplicate = existing.some((l) => l.toLowerCase() === cleanName.toLowerCase());
  if (duplicate) {
    throw new Error(`Ya existe un lote llamado "${cleanName}".`);
  }

  state.hiddenBaseLotes = state.hiddenBaseLotes.filter(
    (l) => l.toLowerCase() !== cleanName.toLowerCase()
  );
  saveHiddenLotesToLocal();

  if (!DEFAULT_BASE_LOTES.some((b) => b.toLowerCase() === cleanName.toLowerCase())) {
    state.customLotes = [...state.customLotes, cleanName];
    saveCustomLotesToLocal();
  }
  return cleanName;
}

// ==================== PERSISTENCIA LOCAL (CACHÉ Y COLA OFFLINE) ====================
function loadLocalStorage() {
  try {
    const rawCache = localStorage.getItem(STORAGE_CACHE_KEY);
    if (rawCache) {
      const parsed = JSON.parse(rawCache);
      state.siembras = Array.isArray(parsed.siembras) ? parsed.siembras : [];
      state.gastos = Array.isArray(parsed.gastos) ? parsed.gastos : [];
      state.lastSyncAt = parsed.lastSyncAt || null;
    }
  } catch {
    state.siembras = [];
    state.gastos = [];
  }

  try {
    const rawQueue = localStorage.getItem(STORAGE_QUEUE_KEY);
    if (rawQueue) {
      const parsedQueue = JSON.parse(rawQueue);
      state.queue = Array.isArray(parsedQueue) ? parsedQueue : [];
    }
  } catch {
    state.queue = [];
  }

  try {
    const rawCustomLotes = localStorage.getItem(STORAGE_CUSTOM_LOTES_KEY);
    if (rawCustomLotes) {
      const parsedLotes = JSON.parse(rawCustomLotes);
      state.customLotes = Array.isArray(parsedLotes)
        ? parsedLotes.filter((l) => typeof l === 'string' && l.trim() !== '')
        : [];
    }
  } catch {
    state.customLotes = [];
  }

  try {
    const rawHiddenLotes = localStorage.getItem(STORAGE_HIDDEN_LOTES_KEY);
    if (rawHiddenLotes) {
      const parsedHidden = JSON.parse(rawHiddenLotes);
      state.hiddenBaseLotes = Array.isArray(parsedHidden)
        ? parsedHidden.filter((l) => typeof l === 'string' && l.trim() !== '')
        : [];
    }
  } catch {
    state.hiddenBaseLotes = [];
  }
}

function saveCacheToLocal() {
  try {
    localStorage.setItem(
      STORAGE_CACHE_KEY,
      JSON.stringify({
        siembras: state.siembras,
        gastos: state.gastos,
        lastSyncAt: state.lastSyncAt
      })
    );
  } catch {
    // Ignorar cuota excedida
  }
}

function saveQueueToLocal() {
  try {
    localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(state.queue));
  } catch {
    // Ignorar cuota excedida
  }
}

function saveCustomLotesToLocal() {
  try {
    localStorage.setItem(STORAGE_CUSTOM_LOTES_KEY, JSON.stringify(state.customLotes));
  } catch {
    // Ignorar cuota excedida
  }
}

function saveHiddenLotesToLocal() {
  try {
    localStorage.setItem(STORAGE_HIDDEN_LOTES_KEY, JSON.stringify(state.hiddenBaseLotes));
  } catch {
    // Ignorar cuota excedida
  }
}

// ==================== SELECTORES DE NEGOCIO ====================
function getActiveSiembraForLote(lote) {
  return state.siembras.find((s) => s.lote === lote && s.estado === 'Activa') || null;
}

function getSiembrasForLote(lote) {
  return state.siembras.filter((s) => s.lote === lote);
}

function getExpensesForSiembra(siembraId) {
  const targetId = String(siembraId);
  return state.gastos
    .filter((g) => String(g.siembra_id) === targetId)
    .sort((a, b) => {
      const dateCmp = String(b.fecha || '').localeCompare(String(a.fecha || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
}

function getTotalForSiembra(siembraId) {
  return getExpensesForSiembra(siembraId).reduce((sum, item) => sum + (Number(item.monto) || 0), 0);
}

function getActiveSiembras() {
  return state.siembras.filter((s) => s.estado === 'Activa');
}

// ==================== ACCESIBILIDAD DE VALIDACIÓN Y ANUNCIOS ====================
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

function syncAria(el, announce = false) {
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

function setupDeferredValidation() {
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
        for (const control of controls) {
          syncAria(control, false);
        }
      });
    },
    true
  );
}

function resetFormValidation(formEl) {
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
function showToast(message) {
  const toastEl = document.getElementById('toast');
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.hidden = true;
  }, 3400);
}

function showErrorBanner(message) {
  const banner = document.getElementById('error-banner');
  document.getElementById('error-banner-text').textContent = message;
  banner.hidden = false;
}

function hideErrorBanner() {
  document.getElementById('error-banner').hidden = true;
}

// ==================== SINCRONIZACIÓN CON SUPABASE ====================
function updateConnectivityUI() {
  const dot = document.getElementById('network-dot');
  const label = document.getElementById('network-label');
  const syncIcon = document.getElementById('sync-icon');
  const pendingBanner = document.getElementById('pending-banner');
  const pendingTitle = document.getElementById('pending-banner-title');
  const pendingBtn = document.getElementById('btn-sync-banner');

  if (state.isSyncing) {
    dot.className = 'w-2 h-2 rounded-full bg-sky-300 animate-pulse';
    label.textContent = 'Sincronizando...';
    syncIcon.classList.add('animate-spin');
  } else if (navigator.onLine) {
    dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
    label.textContent = 'En línea';
    syncIcon.classList.remove('animate-spin');
  } else {
    dot.className = 'w-2 h-2 rounded-full bg-amber-400';
    label.textContent = 'Sin conexión';
    syncIcon.classList.remove('animate-spin');
  }

  const pendingCount = state.queue.length;
  if (pendingCount > 0) {
    pendingBanner.hidden = false;
    pendingTitle.textContent =
      pendingCount === 1
        ? '1 registro pendiente por sincronizar'
        : `${pendingCount} registros pendientes por sincronizar`;
    pendingBtn.hidden = !navigator.onLine || state.isSyncing;
  } else {
    pendingBanner.hidden = true;
  }

  const lastSyncEl = document.getElementById('last-sync-text');
  if (state.lastSyncAt) {
    const dt = new Date(state.lastSyncAt);
    const hora = new Intl.DateTimeFormat('es-PE', {
      hour: '2-digit',
      minute: '2-digit'
    }).format(dt);
    lastSyncEl.textContent = `Actualizado ${hora}`;
  } else {
    lastSyncEl.textContent = navigator.onLine ? 'Sin sincronizar' : 'Modo sin conexión';
  }
}

async function flushOfflineQueue() {
  if (!supabaseClient || !navigator.onLine || state.queue.length === 0) return { synced: 0 };

  const tempIdMap = new Map();
  let syncedCount = 0;

  while (state.queue.length > 0) {
    const item = state.queue[0];

    if (item.type === 'START_SIEMBRA') {
      const { data, error } = await supabaseClient
        .from('siembras')
        .insert([
          {
            lote: item.payload.lote,
            campana: item.payload.campana,
            fecha_inicio: item.payload.fecha_inicio,
            fecha_cierre: null,
            estado: 'Activa'
          }
        ])
        .select()
        .single();

      if (error) {
        if (isNetworkError(error)) throw error;
        throw new Error(`Error al sincronizar siembra (${item.payload.lote}): ${error.message}`);
      }

      if (item.tempId && data?.id != null) {
        tempIdMap.set(String(item.tempId), data.id);
        state.gastos.forEach((g) => {
          if (String(g.siembra_id) === String(item.tempId)) {
            g.siembra_id = data.id;
          }
        });
        state.queue.forEach((queued) => {
          if (queued.payload && String(queued.payload.siembra_id) === String(item.tempId)) {
            queued.payload.siembra_id = data.id;
          }
        });
      }
    } else if (item.type === 'CLOSE_SIEMBRA') {
      const resolvedId = tempIdMap.get(String(item.payload.siembra_id)) ?? item.payload.siembra_id;
      const { error } = await supabaseClient
        .from('siembras')
        .update({
          fecha_cierre: item.payload.fecha_cierre,
          estado: 'Cerrada'
        })
        .eq('id', resolvedId);

      if (error) {
        if (isNetworkError(error)) throw error;
        throw new Error(`Error al sincronizar cierre de siembra: ${error.message}`);
      }
    } else if (item.type === 'ADD_GASTO') {
      const resolvedSiembraId =
        tempIdMap.get(String(item.payload.siembra_id)) ?? item.payload.siembra_id;

      const { data, error } = await supabaseClient
        .from('gastos')
        .insert([
          {
            siembra_id: resolvedSiembraId,
            lote: item.payload.lote,
            fecha: item.payload.fecha,
            concepto: item.payload.concepto,
            monto: item.payload.monto
          }
        ])
        .select()
        .single();

      if (error) {
        if (isNetworkError(error)) throw error;
        throw new Error(`Error al sincronizar gasto (${item.payload.concepto}): ${error.message}`);
      }

      if (item.tempId && data?.id != null) {
        tempIdMap.set(String(item.tempId), data.id);
        state.queue.forEach((queued) => {
          if (queued.payload && String(queued.payload.id) === String(item.tempId)) {
            queued.payload.id = data.id;
          }
        });
      }
    } else if (item.type === 'UPDATE_GASTO') {
      const resolvedGastoId = tempIdMap.get(String(item.payload.id)) ?? item.payload.id;
      const { error } = await supabaseClient
        .from('gastos')
        .update({
          fecha: item.payload.fecha,
          concepto: item.payload.concepto,
          monto: item.payload.monto
        })
        .eq('id', resolvedGastoId);

      if (error) {
        if (isNetworkError(error)) throw error;
        throw new Error(`Error al sincronizar edición de gasto: ${error.message}`);
      }
    } else if (item.type === 'DELETE_GASTO') {
      const resolvedGastoId = tempIdMap.get(String(item.payload.id)) ?? item.payload.id;
      const { error } = await supabaseClient
        .from('gastos')
        .delete()
        .eq('id', resolvedGastoId);

      if (error) {
        if (isNetworkError(error)) throw error;
        throw new Error(`Error al sincronizar eliminación de gasto: ${error.message}`);
      }
    } else if (item.type === 'RENAME_LOTE') {
      const [resS, resG] = await Promise.all([
        supabaseClient
          .from('siembras')
          .update({ lote: item.payload.newLote })
          .eq('lote', item.payload.oldLote),
        supabaseClient
          .from('gastos')
          .update({ lote: item.payload.newLote })
          .eq('lote', item.payload.oldLote)
      ]);

      if (resS.error) {
        if (isNetworkError(resS.error)) throw resS.error;
        throw new Error(`Error al renombrar lote en siembras: ${resS.error.message}`);
      }
      if (resG.error) {
        if (isNetworkError(resG.error)) throw resG.error;
        throw new Error(`Error al renombrar lote en gastos: ${resG.error.message}`);
      }
    }

    state.queue.shift();
    syncedCount += 1;
    saveQueueToLocal();
  }

  return { synced: syncedCount };
}

function mergePendingIntoState(serverSiembras, serverGastos) {
  let mergedSiembras = [...serverSiembras];
  let mergedGastos = [...serverGastos];

  for (const item of state.queue) {
    if (item.type === 'START_SIEMBRA') {
      mergedSiembras.unshift({
        id: item.tempId,
        lote: item.payload.lote,
        campana: item.payload.campana,
        fecha_inicio: item.payload.fecha_inicio,
        fecha_cierre: null,
        estado: 'Activa',
        pendingSync: true
      });
    } else if (item.type === 'CLOSE_SIEMBRA') {
      mergedSiembras = mergedSiembras.map((s) =>
        String(s.id) === String(item.payload.siembra_id)
          ? { ...s, fecha_cierre: item.payload.fecha_cierre, estado: 'Cerrada', pendingSync: true }
          : s
      );
    } else if (item.type === 'ADD_GASTO') {
      mergedGastos.unshift({
        id: item.tempId,
        siembra_id: item.payload.siembra_id,
        lote: item.payload.lote,
        fecha: item.payload.fecha,
        concepto: item.payload.concepto,
        monto: item.payload.monto,
        pendingSync: true
      });
    } else if (item.type === 'UPDATE_GASTO') {
      mergedGastos = mergedGastos.map((g) =>
        String(g.id) === String(item.payload.id)
          ? {
              ...g,
              fecha: item.payload.fecha,
              concepto: item.payload.concepto,
              monto: item.payload.monto,
              pendingSync: true
            }
          : g
      );
    } else if (item.type === 'DELETE_GASTO') {
      mergedGastos = mergedGastos.filter((g) => String(g.id) !== String(item.payload.id));
    } else if (item.type === 'RENAME_LOTE') {
      mergedSiembras = mergedSiembras.map((s) =>
        s.lote === item.payload.oldLote ? { ...s, lote: item.payload.newLote } : s
      );
      mergedGastos = mergedGastos.map((g) =>
        g.lote === item.payload.oldLote ? { ...g, lote: item.payload.newLote } : g
      );
    }
  }

  state.siembras = mergedSiembras;
  state.gastos = mergedGastos;
}

async function syncAndRefresh({ showFeedback = false } = {}) {
  if (state.isSyncing) return;

  if (!supabaseClient) {
    showErrorBanner('No se pudo cargar el cliente de Supabase. Usando datos locales en caché.');
    updateConnectivityUI();
    renderAll();
    return;
  }

  if (!navigator.onLine) {
    updateConnectivityUI();
    if (showFeedback) showToast('Sin señal. Mostrando caché local.');
    return;
  }

  state.isSyncing = true;
  updateConnectivityUI();

  try {
    const { synced } = await flushOfflineQueue();

    const [siembrasRes, gastosRes] = await Promise.all([
      supabaseClient
        .from('siembras')
        .select('*')
        .order('fecha_inicio', { ascending: false })
        .order('id', { ascending: false }),
      supabaseClient
        .from('gastos')
        .select('*')
        .order('fecha', { ascending: false })
        .order('id', { ascending: false })
    ]);

    if (siembrasRes.error) throw siembrasRes.error;
    if (gastosRes.error) throw gastosRes.error;

    mergePendingIntoState(siembrasRes.data || [], gastosRes.data || []);
    state.lastSyncAt = new Date().toISOString();
    saveCacheToLocal();
    hideErrorBanner();

    if (synced > 0) {
      showToast(
        synced === 1
          ? '1 registro pendiente sincronizado con Supabase.'
          : `${synced} registros pendientes sincronizados con Supabase.`
      );
    } else if (showFeedback) {
      showToast('Datos actualizados desde Supabase.');
    }
  } catch (err) {
    if (isNetworkError(err)) {
      if (showFeedback) showToast('Sin señal estable. Usando caché local.');
    } else {
      showErrorBanner(err.message || 'Ocurrió un error al consultar Supabase.');
    }
  } finally {
    state.isSyncing = false;
    updateConnectivityUI();
    renderAll();
  }
}

// ==================== OPERACIONES DE NEGOCIO ====================
async function iniciarSiembra({ lote, campana, fecha_inicio }) {
  if (getActiveSiembraForLote(lote)) {
    throw new Error(`${lote} ya tiene una siembra activa.`);
  }

  if (supabaseClient && navigator.onLine) {
    try {
      const { data, error } = await supabaseClient
        .from('siembras')
        .insert([
          {
            lote,
            campana,
            fecha_inicio,
            fecha_cierre: null,
            estado: 'Activa'
          }
        ])
        .select()
        .single();

      if (error) throw error;

      state.siembras = [data, ...state.siembras];
      state.lastSyncAt = new Date().toISOString();
      saveCacheToLocal();
      return { offline: false };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  const tempId = generateTempId('siembra');
  const localRecord = {
    id: tempId,
    lote,
    campana,
    fecha_inicio,
    fecha_cierre: null,
    estado: 'Activa',
    pendingSync: true
  };

  state.queue.push({
    queueId: generateTempId('q'),
    type: 'START_SIEMBRA',
    tempId,
    payload: { lote, campana, fecha_inicio },
    createdAt: new Date().toISOString()
  });
  state.siembras = [localRecord, ...state.siembras];
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

async function cerrarSiembra({ siembraId, fecha_cierre }) {
  const target = state.siembras.find((s) => String(s.id) === String(siembraId));
  if (!target) throw new Error('No se encontró la siembra seleccionada.');

  const isTemp = String(siembraId).startsWith('siembra_');

  if (supabaseClient && navigator.onLine && !isTemp) {
    try {
      const { data, error } = await supabaseClient
        .from('siembras')
        .update({ fecha_cierre, estado: 'Cerrada' })
        .eq('id', target.id)
        .select()
        .single();

      if (error) throw error;

      state.siembras = state.siembras.map((s) =>
        String(s.id) === String(target.id) ? data : s
      );
      state.lastSyncAt = new Date().toISOString();
      saveCacheToLocal();
      return { offline: false };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  state.queue.push({
    queueId: generateTempId('q'),
    type: 'CLOSE_SIEMBRA',
    payload: { siembra_id: target.id, fecha_cierre },
    createdAt: new Date().toISOString()
  });
  state.siembras = state.siembras.map((s) =>
    String(s.id) === String(target.id)
      ? { ...s, fecha_cierre, estado: 'Cerrada', pendingSync: true }
      : s
  );
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

async function registrarGasto({ lote, fecha, concepto, monto }) {
  const activeSiembra = getActiveSiembraForLote(lote);
  if (!activeSiembra) {
    throw new Error(`El lote "${lote}" no tiene una siembra activa.`);
  }

  const isTempSiembra = String(activeSiembra.id).startsWith('siembra_');

  if (supabaseClient && navigator.onLine && !isTempSiembra) {
    try {
      const { data, error } = await supabaseClient
        .from('gastos')
        .insert([
          {
            siembra_id: activeSiembra.id,
            lote,
            fecha,
            concepto,
            monto
          }
        ])
        .select()
        .single();

      if (error) throw error;

      state.gastos = [data, ...state.gastos];
      state.lastSyncAt = new Date().toISOString();
      saveCacheToLocal();
      return { offline: false };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  const tempId = generateTempId('gasto');
  const localGasto = {
    id: tempId,
    siembra_id: activeSiembra.id,
    lote,
    fecha,
    concepto,
    monto,
    pendingSync: true
  };

  state.queue.push({
    queueId: generateTempId('q'),
    type: 'ADD_GASTO',
    tempId,
    payload: {
      siembra_id: activeSiembra.id,
      lote,
      fecha,
      concepto,
      monto
    },
    createdAt: new Date().toISOString()
  });
  state.gastos = [localGasto, ...state.gastos];
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

async function editarGasto({ id, fecha, concepto, monto }) {
  const target = state.gastos.find((g) => String(g.id) === String(id));
  if (!target) throw new Error('No se encontró el gasto a editar.');

  const isTemp = String(id).startsWith('gasto_');

  if (supabaseClient && navigator.onLine && !isTemp) {
    try {
      const { data, error } = await supabaseClient
        .from('gastos')
        .update({ fecha, concepto, monto })
        .eq('id', target.id)
        .select()
        .single();

      if (error) throw error;

      state.gastos = state.gastos.map((g) =>
        String(g.id) === String(target.id) ? data : g
      );
      state.lastSyncAt = new Date().toISOString();
      saveCacheToLocal();
      return { offline: false };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  state.queue.push({
    queueId: generateTempId('q'),
    type: 'UPDATE_GASTO',
    payload: { id: target.id, fecha, concepto, monto },
    createdAt: new Date().toISOString()
  });
  state.gastos = state.gastos.map((g) =>
    String(g.id) === String(target.id)
      ? { ...g, fecha, concepto, monto, pendingSync: true }
      : g
  );
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

async function eliminarGasto(id) {
  const target = state.gastos.find((g) => String(g.id) === String(id));
  if (!target) throw new Error('No se encontró el gasto a eliminar.');

  const isTemp = String(id).startsWith('gasto_');

  if (supabaseClient && navigator.onLine && !isTemp) {
    try {
      const { error } = await supabaseClient
        .from('gastos')
        .delete()
        .eq('id', target.id);

      if (error) throw error;

      state.gastos = state.gastos.filter((g) => String(g.id) !== String(target.id));
      state.lastSyncAt = new Date().toISOString();
      saveCacheToLocal();
      return { offline: false };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  if (isTemp) {
    state.queue = state.queue.filter(
      (q) => String(q.tempId) !== String(target.id) && String(q.payload?.id) !== String(target.id)
    );
  } else {
    state.queue.push({
      queueId: generateTempId('q'),
      type: 'DELETE_GASTO',
      payload: { id: target.id },
      createdAt: new Date().toISOString()
    });
  }
  state.gastos = state.gastos.filter((g) => String(g.id) !== String(target.id));
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

async function renombrarLote(oldLote, rawNewLote) {
  const newLote = String(rawNewLote || '').trim().replace(/\s+/g, ' ');
  if (!newLote) throw new Error('Escribe el nuevo nombre del lote.');

  const duplicate = getAllLotes().some(
    (l) => l.toLowerCase() === newLote.toLowerCase() && l !== oldLote
  );
  if (duplicate) {
    throw new Error(`Ya existe un lote llamado "${newLote}".`);
  }

  if (oldLote === newLote) return { offline: false };

  const hasRecords = getSiembrasForLote(oldLote).length > 0;
  let offline = false;

  if (hasRecords) {
    if (supabaseClient && navigator.onLine) {
      try {
        const [resS, resG] = await Promise.all([
          supabaseClient.from('siembras').update({ lote: newLote }).eq('lote', oldLote),
          supabaseClient.from('gastos').update({ lote: newLote }).eq('lote', oldLote)
        ]);
        if (resS.error) throw resS.error;
        if (resG.error) throw resG.error;
        state.lastSyncAt = new Date().toISOString();
      } catch (err) {
        if (!isNetworkError(err)) throw err;
        offline = true;
      }
    } else {
      offline = true;
    }

    if (offline) {
      state.queue.push({
        queueId: generateTempId('q'),
        type: 'RENAME_LOTE',
        payload: { oldLote, newLote },
        createdAt: new Date().toISOString()
      });
      saveQueueToLocal();
    }
  }

  // Actualizar registros en memoria
  state.siembras = state.siembras.map((s) => (s.lote === oldLote ? { ...s, lote: newLote } : s));
  state.gastos = state.gastos.map((g) => (g.lote === oldLote ? { ...g, lote: newLote } : g));

  // Actualizar listas de lotes locales
  if (DEFAULT_BASE_LOTES.includes(oldLote) && !state.hiddenBaseLotes.includes(oldLote)) {
    state.hiddenBaseLotes = [...state.hiddenBaseLotes, oldLote];
    saveHiddenLotesToLocal();
  }
  state.hiddenBaseLotes = state.hiddenBaseLotes.filter(
    (l) => l.toLowerCase() !== newLote.toLowerCase()
  );
  saveHiddenLotesToLocal();

  state.customLotes = state.customLotes.filter((l) => l !== oldLote);
  if (!DEFAULT_BASE_LOTES.includes(newLote)) {
    state.customLotes.push(newLote);
  }
  saveCustomLotesToLocal();

  if (state.selectedLoteForExpense === oldLote) state.selectedLoteForExpense = newLote;
  if (state.filterLote === oldLote) state.filterLote = newLote;
  saveCacheToLocal();

  return { offline, newLote };
}

function eliminarLoteVacio(lote) {
  if (getSiembrasForLote(lote).length > 0) {
    throw new Error('No se puede eliminar un lote que tiene siembras activas o historial.');
  }

  if (DEFAULT_BASE_LOTES.includes(lote) && !state.hiddenBaseLotes.includes(lote)) {
    state.hiddenBaseLotes = [...state.hiddenBaseLotes, lote];
    saveHiddenLotesToLocal();
  }
  state.customLotes = state.customLotes.filter((l) => l !== lote);
  saveCustomLotesToLocal();

  if (state.selectedLoteForExpense === lote) state.selectedLoteForExpense = '';
  if (state.filterLote === lote) state.filterLote = 'Todos';
}

// ==================== CONSTRUCCIÓN SEGURA DEL DOM ====================
function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function renderSummaryAndLotes() {
  const allLotes = getAllLotes();
  const activeSiembras = getActiveSiembras();
  const totalActiva = activeSiembras.reduce((sum, s) => sum + getTotalForSiembra(s.id), 0);

  document.getElementById('total-inversion-activa').textContent = formatMoney(totalActiva);
  document.getElementById('badge-lotes-activos').textContent =
    `${activeSiembras.length} de ${allLotes.length} lotes activos`;

  const container = document.getElementById('lotes-cards');
  const cards = allLotes.map((lote) => {
    const active = getActiveSiembraForLote(lote);
    const hasHistory = getSiembrasForLote(lote).length > 0;
    const card = createEl(
      'article',
      active
        ? 'rounded-2xl bg-white border border-green-300 p-4 shadow-sm space-y-3'
        : 'rounded-2xl bg-white border border-stone-200 p-4 shadow-sm space-y-3'
    );

    const topRow = createEl('div', 'flex items-start justify-between gap-3');
    const infoCol = createEl('div', 'min-w-0 space-y-1');

    const titleLine = createEl('div', 'flex items-center flex-wrap gap-2');
    titleLine.append(createEl('h3', 'text-base font-bold text-gray-900', lote));

    if (active) {
      titleLine.append(
        createEl(
          'span',
          'px-2 py-0.5 rounded-full bg-green-100 text-green-800 text-xs font-bold',
          'Activa'
        )
      );
      if (active.pendingSync) {
        titleLine.append(
          createEl(
            'span',
            'px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold',
            'Pendiente sync'
          )
        );
      }
      infoCol.append(titleLine);
      infoCol.append(createEl('p', 'text-sm font-semibold text-gray-800 truncate', active.campana));
      infoCol.append(
        createEl('p', 'text-xs text-gray-500', `Inicio: ${formatLocalDate(active.fecha_inicio)}`)
      );
    } else {
      titleLine.append(
        createEl(
          'span',
          'px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 text-xs font-semibold',
          'Sin siembra activa'
        )
      );
      infoCol.append(titleLine);
      infoCol.append(
        createEl('p', 'text-xs text-gray-500', 'Disponible para iniciar una nueva campaña.')
      );
    }

    topRow.append(infoCol);

    if (active) {
      const totalLote = getTotalForSiembra(active.id);
      const totalBox = createEl('div', 'text-right shrink-0');
      totalBox.append(createEl('p', 'text-[11px] uppercase font-semibold text-gray-500', 'Acumulado'));
      totalBox.append(
        createEl('p', 'text-lg font-extrabold text-green-800 tabular-nums', formatMoney(totalLote))
      );
      topRow.append(totalBox);
    }

    card.append(topRow);

    const actionsRow = createEl('div', 'flex items-center justify-between gap-2 flex-wrap pt-1');

    // Acciones de gestión del lote (Renombrar / Eliminar si no tiene historial)
    const manageGroup = createEl('div', 'flex items-center gap-1.5');
    const renameBtn = createEl(
      'button',
      'px-3 py-2 rounded-xl border border-stone-300 bg-stone-50 hover:bg-stone-100 text-gray-700 text-xs font-semibold transition-colors',
      'Renombrar'
    );
    renameBtn.type = 'button';
    renameBtn.addEventListener('click', () => openEditarLoteDialog(lote));
    manageGroup.append(renameBtn);

    if (!hasHistory) {
      const deleteLoteBtn = createEl(
        'button',
        'px-3 py-2 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors',
        'Eliminar'
      );
      deleteLoteBtn.type = 'button';
      deleteLoteBtn.addEventListener('click', () => openEliminarLoteDialog(lote));
      manageGroup.append(deleteLoteBtn);
    }

    actionsRow.append(manageGroup);

    if (active) {
      const closeBtn = createEl(
        'button',
        'px-4 py-2.5 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-sm font-bold transition-colors',
        'Cerrar Siembra'
      );
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => openCerrarDialog(active));
      actionsRow.append(closeBtn);
    } else {
      const startBtn = createEl(
        'button',
        'px-4 py-2.5 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-bold transition-colors',
        '+ Iniciar Siembra'
      );
      startBtn.type = 'button';
      startBtn.addEventListener('click', () => openIniciarDialog(lote));
      actionsRow.append(startBtn);
    }

    card.append(actionsRow);
    return card;
  });

  container.replaceChildren(...cards);
}

function renderExpenseFormLoteOptions() {
  const allLotes = getAllLotes();
  const activeSiembras = getActiveSiembras();
  const activeLotes = allLotes.filter((lote) =>
    activeSiembras.some((s) => s.lote === lote)
  );

  const formEl = document.getElementById('expense-form');
  const noticeEl = document.getElementById('no-active-lotes-notice');
  const optionsContainer = document.getElementById('expense-lote-options');
  const loteErrorEl = document.getElementById('lote-error');

  if (activeLotes.length === 0) {
    formEl.hidden = true;
    noticeEl.hidden = false;
    state.selectedLoteForExpense = '';
    optionsContainer.replaceChildren();
    return;
  }

  formEl.hidden = false;
  noticeEl.hidden = true;

  if (!activeLotes.includes(state.selectedLoteForExpense)) {
    state.selectedLoteForExpense = activeLotes[0];
  }

  const radioButtons = [];
  const nodes = allLotes.map((lote) => {
    const isActive = activeLotes.includes(lote);
    const isSelected = state.selectedLoteForExpense === lote;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');

    if (!isActive) {
      btn.disabled = true;
      btn.tabIndex = -1;
      btn.className =
        'min-w-[5.75rem] flex-1 flex flex-col items-center justify-center rounded-xl border border-stone-200 bg-stone-100 px-3 py-2 text-center text-xs font-semibold text-stone-400 cursor-not-allowed';
      btn.append(createEl('span', 'truncate max-w-full', lote));
      btn.append(createEl('span', 'text-[10px] font-normal', 'Inactiva'));
    } else if (isSelected) {
      btn.tabIndex = 0;
      btn.className =
        'min-w-[5.75rem] flex-1 flex flex-col items-center justify-center rounded-xl border-2 border-green-700 bg-green-700 text-white px-3 py-2 text-center text-sm font-bold cursor-pointer shadow-sm transition-colors';
      btn.append(createEl('span', 'truncate max-w-full', lote));
    } else {
      btn.tabIndex = -1;
      btn.className =
        'min-w-[5.75rem] flex-1 flex flex-col items-center justify-center rounded-xl border border-stone-300 bg-white text-gray-800 hover:border-green-600 hover:bg-green-50/50 px-3 py-2 text-center text-sm font-semibold cursor-pointer transition-colors';
      btn.append(createEl('span', 'truncate max-w-full', lote));
    }

    if (isActive) {
      radioButtons.push({ lote, btn });
      btn.addEventListener('click', () => {
        state.selectedLoteForExpense = lote;
        loteErrorEl.hidden = true;
        renderExpenseFormLoteOptions();
      });

      btn.addEventListener('keydown', (e) => {
        if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) return;
        e.preventDefault();
        const idx = radioButtons.findIndex((item) => item.lote === lote);
        if (idx === -1 || radioButtons.length < 2) return;
        const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (idx + delta + radioButtons.length) % radioButtons.length;
        const nextLote = radioButtons[nextIdx].lote;
        state.selectedLoteForExpense = nextLote;
        loteErrorEl.hidden = true;
        renderExpenseFormLoteOptions();
        const focusTarget = optionsContainer.querySelector('[role="radio"][aria-checked="true"]');
        focusTarget?.focus();
      });
    }

    return btn;
  });

  optionsContainer.replaceChildren(...nodes);
}

function renderRecentActiveExpenses() {
  const activeSiembras = getActiveSiembras();
  const activeMap = new Map(activeSiembras.map((s) => [String(s.id), s]));

  const activeExpenses = state.gastos
    .filter((g) => activeMap.has(String(g.siembra_id)))
    .sort((a, b) => {
      const dateCmp = String(b.fecha || '').localeCompare(String(a.fecha || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });

  document.getElementById('active-gastos-count').textContent =
    activeExpenses.length === 1 ? '1 registro' : `${activeExpenses.length} registros`;

  const listEl = document.getElementById('recent-expenses-list');

  if (activeExpenses.length === 0) {
    const empty = createEl(
      'li',
      'rounded-2xl bg-white border border-dashed border-stone-300 p-5 text-center text-sm text-gray-500',
      'Aún no hay gastos registrados en las siembras activas.'
    );
    listEl.replaceChildren(empty);
    return;
  }

  const items = activeExpenses.slice(0, 25).map((g) => {
    const siembra = activeMap.get(String(g.siembra_id));
    const li = createEl(
      'li',
      'rounded-xl bg-white border border-stone-200 p-3.5 shadow-sm space-y-2.5'
    );

    const topRow = createEl('div', 'flex items-start justify-between gap-3');
    const left = createEl('div', 'min-w-0 space-y-0.5');
    const titleRow = createEl('div', 'flex items-center flex-wrap gap-1.5');
    titleRow.append(createEl('span', 'text-sm font-bold text-gray-900', g.concepto));
    if (g.pendingSync) {
      titleRow.append(
        createEl(
          'span',
          'px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold',
          'Pendiente sync'
        )
      );
    }
    left.append(titleRow);

    const metaText = siembra
      ? `${g.lote} · ${siembra.campana} · ${formatLocalDate(g.fecha)}`
      : `${g.lote} · ${formatLocalDate(g.fecha)}`;
    left.append(createEl('p', 'text-xs text-gray-500 truncate', metaText));

    const right = createEl('p', 'text-base font-extrabold text-gray-900 tabular-nums shrink-0', formatMoney(g.monto));
    topRow.append(left, right);

    const actionRow = createEl('div', 'flex items-center justify-end gap-2 border-t border-stone-100 pt-2');
    const editBtn = createEl(
      'button',
      'px-3 py-1.5 rounded-lg border border-stone-300 bg-stone-50 hover:bg-stone-100 text-gray-700 text-xs font-semibold transition-colors',
      'Editar'
    );
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => openEditarGastoDialog(g));

    const delBtn = createEl(
      'button',
      'px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors',
      'Eliminar'
    );
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => openEliminarGastoDialog(g));

    actionRow.append(editBtn, delBtn);
    li.append(topRow, actionRow);
    return li;
  });

  listEl.replaceChildren(...items);
}

function renderFilterControls() {
  const loteFilters = ['Todos', ...getAllLotes()];
  if (!loteFilters.includes(state.filterLote)) {
    state.filterLote = 'Todos';
  }

  const loteGroup = document.getElementById('filter-lote-group');
  loteGroup.replaceChildren(
    ...loteFilters.map((option) => {
      const isActive = state.filterLote === option;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.textContent = option;
      btn.className = isActive
        ? 'px-3.5 py-2 rounded-xl bg-green-700 text-white font-bold text-xs cursor-pointer shadow-sm transition-colors'
        : 'px-3.5 py-2 rounded-xl border border-stone-300 bg-stone-50 text-gray-700 font-semibold text-xs cursor-pointer hover:bg-stone-100 transition-colors';

      btn.addEventListener('click', () => {
        state.filterLote = option;
        renderHistoryView();
      });

      return btn;
    })
  );

  const estadoFilters = ['Todas', 'Activa', 'Cerrada'];
  const estadoGroup = document.getElementById('filter-estado-group');
  estadoGroup.replaceChildren(
    ...estadoFilters.map((option) => {
      const isActive = state.filterEstado === option;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.textContent = option;
      btn.className = isActive
        ? 'flex items-center justify-center rounded-xl bg-green-700 text-white font-bold text-xs px-2 py-2.5 cursor-pointer shadow-sm transition-colors'
        : 'flex items-center justify-center rounded-xl border border-stone-300 bg-stone-50 text-gray-700 font-semibold text-xs px-2 py-2.5 cursor-pointer hover:bg-stone-100 transition-colors';

      btn.addEventListener('click', () => {
        state.filterEstado = option;
        renderHistoryView();
      });

      return btn;
    })
  );
}

function renderHistoryView() {
  renderFilterControls();

  const filtered = state.siembras
    .filter((s) => {
      if (state.filterLote !== 'Todos' && s.lote !== state.filterLote) return false;
      if (state.filterEstado !== 'Todas' && s.estado !== state.filterEstado) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.estado !== b.estado) return a.estado === 'Activa' ? -1 : 1;
      return String(b.fecha_inicio || '').localeCompare(String(a.fecha_inicio || ''));
    });

  const totalFiltered = filtered.reduce((sum, s) => sum + getTotalForSiembra(s.id), 0);

  document.getElementById('history-count').textContent =
    filtered.length === 1 ? '1 siembra' : `${filtered.length} siembras`;
  document.getElementById('history-total-amount').textContent = formatMoney(totalFiltered);
  document.getElementById('history-siembras-total').textContent = String(filtered.length);

  const listEl = document.getElementById('history-siembras-list');

  if (filtered.length === 0) {
    const empty = createEl(
      'li',
      'rounded-2xl bg-white border border-dashed border-stone-300 p-6 text-center text-sm text-gray-500',
      'No hay siembras que coincidan con los filtros seleccionados.'
    );
    listEl.replaceChildren(empty);
    return;
  }

  const nodes = filtered.map((siembra) => {
    const key = String(siembra.id);
    const isExpanded = state.expandedSiembras.has(key);
    const expenses = getExpensesForSiembra(siembra.id);
    const total = expenses.reduce((sum, g) => sum + (Number(g.monto) || 0), 0);
    const detailId = `siembra-detalle-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

    const li = createEl('li', 'rounded-2xl bg-white border border-stone-200 shadow-sm overflow-hidden');

    const headingWrap = createEl('h3', 'm-0');
    const toggleBtn = createEl(
      'button',
      'w-full text-left p-4 hover:bg-stone-50 transition-colors flex flex-col gap-2'
    );
    toggleBtn.type = 'button';
    toggleBtn.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    toggleBtn.setAttribute('aria-controls', detailId);

    const row1 = createEl('div', 'w-full flex items-start justify-between gap-3');
    const leftTags = createEl('div', 'flex items-center flex-wrap gap-1.5');
    leftTags.append(createEl('span', 'text-xs font-bold px-2.5 py-0.5 rounded-full bg-stone-100 text-gray-800', siembra.lote));
    leftTags.append(
      createEl(
        'span',
        siembra.estado === 'Activa'
          ? 'text-xs font-bold px-2.5 py-0.5 rounded-full bg-green-100 text-green-800'
          : 'text-xs font-bold px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700',
        siembra.estado
      )
    );
    if (siembra.pendingSync) {
      leftTags.append(
        createEl('span', 'text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800', 'Pendiente sync')
      );
    }

    const totalBadge = createEl('span', 'text-lg font-extrabold text-green-800 tabular-nums shrink-0', formatMoney(total));
    row1.append(leftTags, totalBadge);

    const row2 = createEl('div', 'w-full flex items-center justify-between gap-2');
    row2.append(createEl('span', 'text-base font-bold text-gray-900', siembra.campana));

    const chevron = document.createElementNS('[http://www.w3.org/2000/svg](http://www.w3.org/2000/svg)', 'svg');
    chevron.setAttribute('viewBox', '0 0 24 24');
    chevron.setAttribute('fill', 'none');
    chevron.setAttribute('stroke', 'currentColor');
    chevron.setAttribute('stroke-width', '2');
    chevron.setAttribute('aria-hidden', 'true');
    chevron.setAttribute(
      'class',
      `w-5 h-5 text-gray-500 shrink-0 transition-transform ${isExpanded ? 'rotate-180' : ''}`
    );
    const path = document.createElementNS('[http://www.w3.org/2000/svg](http://www.w3.org/2000/svg)', 'path');
    path.setAttribute('d', 'm6 9 6 6 6-6');
    chevron.append(path);
    row2.append(chevron);

    const cierreText = siembra.fecha_cierre ? formatLocalDate(siembra.fecha_cierre) : 'En curso';
    const row3 = createEl(
      'div',
      'w-full flex items-center justify-between gap-2 text-xs text-gray-600'
    );
    row3.append(
      createEl(
        'span',
        '',
        `Inicio: ${formatLocalDate(siembra.fecha_inicio)} · Cierre: ${cierreText}`
      )
    );
    row3.append(
      createEl(
        'span',
        'font-semibold text-green-800 shrink-0',
        expenses.length === 1 ? '1 gasto' : `${expenses.length} gastos`
      )
    );

    toggleBtn.append(row1, row2, row3);
    toggleBtn.addEventListener('click', () => {
      if (state.expandedSiembras.has(key)) {
        state.expandedSiembras.delete(key);
      } else {
        state.expandedSiembras.add(key);
      }
      renderHistoryView();
    });

    headingWrap.append(toggleBtn);
    li.append(headingWrap);

    // Panel desplegable con el detalle completo de gastos y botones Editar / Eliminar
    const detailPanel = createEl('div', 'border-t border-stone-200 bg-stone-50/70 p-4');
    detailPanel.id = detailId;
    detailPanel.hidden = !isExpanded;

    if (expenses.length === 0) {
      detailPanel.append(
        createEl('p', 'text-xs text-gray-500 text-center py-2', 'Esta siembra no tiene gastos registrados.')
      );
    } else {
      const expenseCards = createEl('ul', 'space-y-2');
      expenses.forEach((g) => {
        const itemLi = createEl(
          'li',
          'rounded-xl bg-white border border-stone-200 p-3 flex items-center justify-between gap-2.5'
        );
        const infoDiv = createEl('div', 'min-w-0');
        const cRow = createEl('div', 'flex items-center flex-wrap gap-1.5');
        cRow.append(createEl('span', 'text-sm font-bold text-gray-900', g.concepto));
        if (g.pendingSync) {
          cRow.append(
            createEl(
              'span',
              'px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold',
              'Pendiente'
            )
          );
        }
        infoDiv.append(cRow);
        infoDiv.append(createEl('p', 'text-xs text-gray-500 tabular-nums', formatLocalDate(g.fecha)));

        const rightCol = createEl('div', 'flex flex-col items-end gap-1.5 shrink-0');
        rightCol.append(
          createEl('span', 'text-sm font-extrabold text-gray-900 tabular-nums', formatMoney(g.monto))
        );

        const btnsDiv = createEl('div', 'flex items-center gap-1.5');
        const editBtn = createEl(
          'button',
          'px-2.5 py-1 rounded-lg border border-stone-300 bg-stone-50 hover:bg-stone-100 text-gray-700 text-xs font-semibold',
          'Editar'
        );
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openEditarGastoDialog(g));

        const delBtn = createEl(
          'button',
          'px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold',
          'Eliminar'
        );
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => openEliminarGastoDialog(g));

        btnsDiv.append(editBtn, delBtn);
        rightCol.append(btnsDiv);

        itemLi.append(infoDiv, rightCol);
        expenseCards.append(itemLi);
      });
      detailPanel.append(expenseCards);
    }

    li.append(detailPanel);
    return li;
  });

  listEl.replaceChildren(...nodes);
}

function renderAll() {
  renderSummaryAndLotes();
  renderExpenseFormLoteOptions();
  renderRecentActiveExpenses();
  if (state.activeTab === 'historial') {
    renderHistoryView();
  }
}

// ==================== NAVEGACIÓN ENTRE PANTALLAS ====================
function switchTab(tab) {
  state.activeTab = tab;
  const viewInicio = document.getElementById('view-inicio');
  const viewHistorial = document.getElementById('view-historial');
  const btnInicio = document.getElementById('nav-btn-inicio');
  const btnHistorial = document.getElementById('nav-btn-historial');

  if (tab === 'inicio') {
    viewInicio.hidden = false;
    viewHistorial.hidden = true;
    btnInicio.setAttribute('aria-current', 'page');
    btnHistorial.removeAttribute('aria-current');
    btnInicio.className =
      'flex flex-col items-center justify-center gap-1 py-2 px-3 text-xs font-bold text-green-800 border-t-2 border-green-700 bg-green-50/50';
    btnHistorial.className =
      'flex flex-col items-center justify-center gap-1 py-2 px-3 text-xs font-semibold text-gray-600 border-t-2 border-transparent hover:text-gray-900';
    document.title = 'Inicio | Control de Gastos de Siembra';
    renderAll();
  } else {
    viewInicio.hidden = true;
    viewHistorial.hidden = false;
    btnHistorial.setAttribute('aria-current', 'page');
    btnInicio.removeAttribute('aria-current');
    btnHistorial.className =
      'flex flex-col items-center justify-center gap-1 py-2 px-3 text-xs font-bold text-green-800 border-t-2 border-green-700 bg-green-50/50';
    btnInicio.className =
      'flex flex-col items-center justify-center gap-1 py-2 px-3 text-xs font-semibold text-gray-600 border-t-2 border-transparent hover:text-gray-900';
    document.title = 'Historial | Control de Gastos de Siembra';
    renderHistoryView();
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

// ==================== DIÁLOGOS MODALES (<dialog>) ====================
const dialogNuevoLote = document.getElementById('dialog-nuevo-lote');
const dialogEditarLote = document.getElementById('dialog-editar-lote');
const dialogEditarGasto = document.getElementById('dialog-editar-gasto');
const dialogConfirmarEliminar = document.getElementById('dialog-confirmar-eliminar');
const dialogIniciar = document.getElementById('dialog-iniciar');
const dialogCerrar = document.getElementById('dialog-cerrar');

let closingTargetSiembra = null;
let pendingDeleteAction = null;

function openNuevoLoteDialog() {
  const form = document.getElementById('form-nuevo-lote');
  form.reset();
  resetFormValidation(form);
  document.getElementById('nuevo-lote-error-text').textContent =
    'Ingresa un nombre válido y que no esté duplicado.';
  dialogNuevoLote.showModal();
}

function openEditarLoteDialog(lote) {
  const form = document.getElementById('form-editar-lote');
  form.reset();
  resetFormValidation(form);
  document.getElementById('editar-lote-actual').value = lote;
  document.getElementById('editar-lote-nuevo').value = lote;
  document.getElementById('editar-lote-error-text').textContent =
    'Ingresa un nombre válido y que no esté duplicado.';
  dialogEditarLote.showModal();
}

function openEditarGastoDialog(gasto) {
  const form = document.getElementById('form-editar-gasto');
  form.reset();
  resetFormValidation(form);
  document.getElementById('editar-gasto-id').value = String(gasto.id);
  document.getElementById('editar-gasto-sub').textContent = `${gasto.lote} · ${formatLocalDate(gasto.fecha)}`;
  document.getElementById('editar-gasto-monto').value = Number(gasto.monto).toFixed(2);
  document.getElementById('editar-gasto-fecha').value = String(gasto.fecha || '').split('T')[0];
  document.getElementById('editar-gasto-concepto').value = gasto.concepto || '';
  dialogEditarGasto.showModal();
}

function openEliminarGastoDialog(gasto) {
  document.getElementById('dialog-eliminar-title').textContent = 'Eliminar Gasto';
  document.getElementById('dialog-eliminar-desc').textContent =
    `¿Seguro que deseas eliminar "${gasto.concepto}" por ${formatMoney(gasto.monto)} en ${gasto.lote}? Esta acción descontará el monto del total.`;

  pendingDeleteAction = async () => {
    const result = await eliminarGasto(gasto.id);
    updateConnectivityUI();
    renderAll();
    showToast(
      result.offline
        ? 'Gasto eliminado sin conexión. Se sincronizará al volver la señal.'
        : 'Gasto eliminado correctamente.'
    );
  };
  dialogConfirmarEliminar.showModal();
}

function openEliminarLoteDialog(lote) {
  document.getElementById('dialog-eliminar-title').textContent = 'Eliminar Lote';
  document.getElementById('dialog-eliminar-desc').textContent =
    `¿Seguro que deseas eliminar "${lote}"? Este lote aún no tiene campañas ni gastos registrados.`;

  pendingDeleteAction = async () => {
    eliminarLoteVacio(lote);
    renderAll();
    showToast(`Lote "${lote}" eliminado.`);
  };
  dialogConfirmarEliminar.showModal();
}

function openIniciarDialog(lote) {
  const form = document.getElementById('form-iniciar-siembra');
  form.reset();
  resetFormValidation(form);

  document.getElementById('dialog-iniciar-lote-label').textContent = lote;
  document.getElementById('iniciar-lote').value = lote;
  document.getElementById('iniciar-fecha').value = getLocalTodayISO();
  dialogIniciar.showModal();
}

function openCerrarDialog(siembra) {
  closingTargetSiembra = siembra;
  const form = document.getElementById('form-cerrar-siembra');
  form.reset();
  resetFormValidation(form);

  const total = getTotalForSiembra(siembra.id);
  document.getElementById('cerrar-siembra-id').value = String(siembra.id);
  document.getElementById('cerrar-resumen-titulo').textContent = `${siembra.lote} · ${siembra.campana}`;
  document.getElementById('cerrar-resumen-inicio').textContent =
    `Fecha de inicio: ${formatLocalDate(siembra.fecha_inicio)}`;
  document.getElementById('cerrar-resumen-total').textContent =
    `Total acumulado: ${formatMoney(total)}`;

  const fechaCierreInput = document.getElementById('cerrar-fecha');
  fechaCierreInput.min = siembra.fecha_inicio || '';
  fechaCierreInput.value = getLocalTodayISO();
  dialogCerrar.showModal();
}

function setupDialogs() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close('dismiss');
      });
    }
  }

  for (const dlg of [
    dialogNuevoLote,
    dialogEditarLote,
    dialogEditarGasto,
    dialogConfirmarEliminar,
    dialogIniciar,
    dialogCerrar
  ]) {
    dlg.addEventListener('close', () => {
      dlg.returnValue = '';
      if (dlg === dialogCerrar) closingTargetSiembra = null;
      if (dlg === dialogConfirmarEliminar) pendingDeleteAction = null;
    });
  }

  document.getElementById('btn-cancelar-nuevo-lote').addEventListener('click', () => dialogNuevoLote.close('cancel'));
  document.getElementById('btn-x-nuevo-lote').addEventListener('click', () => dialogNuevoLote.close('cancel'));
  document.getElementById('btn-cancelar-editar-lote').addEventListener('click', () => dialogEditarLote.close('cancel'));
  document.getElementById('btn-x-editar-lote').addEventListener('click', () => dialogEditarLote.close('cancel'));
  document.getElementById('btn-cancelar-editar-gasto').addEventListener('click', () => dialogEditarGasto.close('cancel'));
  document.getElementById('btn-x-editar-gasto').addEventListener('click', () => dialogEditarGasto.close('cancel'));
  document.getElementById('btn-cancelar-eliminar').addEventListener('click', () => dialogConfirmarEliminar.close('cancel'));
  document.getElementById('btn-x-eliminar').addEventListener('click', () => dialogConfirmarEliminar.close('cancel'));
  document.getElementById('btn-cancelar-iniciar').addEventListener('click', () => dialogIniciar.close('cancel'));
  document.getElementById('btn-x-iniciar').addEventListener('click', () => dialogIniciar.close('cancel'));
  document.getElementById('btn-cancelar-cerrar').addEventListener('click', () => dialogCerrar.close('cancel'));
  document.getElementById('btn-x-cerrar').addEventListener('click', () => dialogCerrar.close('cancel'));

  const btnConfirmarEliminar = document.getElementById('btn-confirmar-eliminar');
  btnConfirmarEliminar.addEventListener('click', async () => {
    if (!pendingDeleteAction) return;
    btnConfirmarEliminar.disabled = true;
    btnConfirmarEliminar.textContent = 'Eliminando...';
    try {
      await pendingDeleteAction();
      dialogConfirmarEliminar.close('confirm');
    } catch (err) {
      showErrorBanner(err.message || 'No se pudo completar la eliminación.');
    } finally {
      btnConfirmarEliminar.disabled = false;
      btnConfirmarEliminar.textContent = 'Eliminar';
    }
  });
}

// ==================== MANEJO DE FORMULARIOS ====================
function setupForms() {
  const conceptoInput = document.getElementById('gasto-concepto');
  const conceptChips = Array.from(document.querySelectorAll('.concept-chip'));

  function syncConceptChips() {
    const current = conceptoInput.value.trim().toLowerCase();
    conceptChips.forEach((chip) => {
      const isMatch = chip.dataset.concept.toLowerCase() === current;
      chip.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
      chip.classList.toggle('bg-green-700', isMatch);
      chip.classList.toggle('text-white', isMatch);
      chip.classList.toggle('border-green-700', isMatch);
      chip.classList.toggle('bg-stone-50', !isMatch);
      chip.classList.toggle('text-gray-800', !isMatch);
      chip.classList.toggle('border-stone-300', !isMatch);
    });
  }

  conceptChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      conceptoInput.value = chip.dataset.concept;
      conceptoInput.setCustomValidity('');
      syncConceptChips();
      syncAria(conceptoInput, false);
    });
  });

  conceptoInput.addEventListener('input', () => {
    conceptoInput.setCustomValidity('');
    syncConceptChips();
  });

  const montoInput = document.getElementById('gasto-monto');
  montoInput.addEventListener('input', () => {
    montoInput.setCustomValidity('');
  });

  // Submit: Registrar Gasto
  const expenseForm = document.getElementById('expense-form');
  const submitGastoBtn = document.getElementById('btn-submit-gasto');
  const loteErrorEl = document.getElementById('lote-error');

  expenseForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const activeLotes = getAllLotes().filter((lote) => Boolean(getActiveSiembraForLote(lote)));
    const loteValid = Boolean(
      state.selectedLoteForExpense && activeLotes.includes(state.selectedLoteForExpense)
    );
    loteErrorEl.hidden = loteValid;

    const parsedAmount = parseDecimalAmount(montoInput.value);
    if (Number.isNaN(parsedAmount)) {
      montoInput.setCustomValidity('Ingresa un monto numérico válido mayor a 0.');
    } else {
      montoInput.setCustomValidity('');
    }

    if (!conceptoInput.value.trim()) {
      conceptoInput.setCustomValidity('Indica el concepto del gasto.');
    } else {
      conceptoInput.setCustomValidity('');
    }

    if (!loteValid || !expenseForm.checkValidity()) {
      const firstInvalid = expenseForm.querySelector(':invalid');
      expenseForm.querySelectorAll('input, select, textarea').forEach((el) => {
        if (!el.checkValidity()) {
          el.dispatchEvent(new Event('invalid', { cancelable: true }));
        }
      });
      if (!loteValid) {
        document.querySelector('#expense-lote-options [role="radio"]:not(:disabled)')?.focus();
      } else if (firstInvalid) {
        firstInvalid.focus();
      }
      return;
    }

    const lote = state.selectedLoteForExpense;
    const fecha = document.getElementById('gasto-fecha').value;
    const concepto = conceptoInput.value.trim();

    submitGastoBtn.disabled = true;
    submitGastoBtn.textContent = 'Guardando...';

    try {
      const result = await registrarGasto({
        lote,
        fecha,
        concepto,
        monto: parsedAmount
      });

      expenseForm.reset();
      document.getElementById('gasto-fecha').value = getLocalTodayISO();
      loteErrorEl.hidden = true;
      syncConceptChips();
      resetFormValidation(expenseForm);

      updateConnectivityUI();
      renderAll();
      showToast(
        result.offline
          ? 'Gasto guardado sin conexión. Se sincronizará al volver la señal.'
          : `Gasto de ${formatMoney(parsedAmount)} registrado en ${lote}.`
      );
    } catch (err) {
      showErrorBanner(err.message || 'No se pudo registrar el gasto.');
    } finally {
      submitGastoBtn.disabled = false;
      submitGastoBtn.textContent = 'Guardar Gasto';
    }
  });

  // Submit: Editar Gasto
  const formEditarGasto = document.getElementById('form-editar-gasto');
  const btnConfirmarEditarGasto = document.getElementById('btn-confirmar-editar-gasto');
  const editMontoInput = document.getElementById('editar-gasto-monto');
  const editConceptoInput = document.getElementById('editar-gasto-concepto');

  editMontoInput.addEventListener('input', () => editMontoInput.setCustomValidity(''));
  editConceptoInput.addEventListener('input', () => editConceptoInput.setCustomValidity(''));

  formEditarGasto.addEventListener('submit', async (e) => {
    e.preventDefault();

    const parsedAmount = parseDecimalAmount(editMontoInput.value);
    if (Number.isNaN(parsedAmount)) {
      editMontoInput.setCustomValidity('Ingresa un monto numérico válido mayor a 0.');
    } else {
      editMontoInput.setCustomValidity('');
    }

    if (!editConceptoInput.value.trim()) {
      editConceptoInput.setCustomValidity('Indica el concepto del gasto.');
    } else {
      editConceptoInput.setCustomValidity('');
    }

    if (!formEditarGasto.checkValidity()) {
      const firstInvalid = formEditarGasto.querySelector(':invalid');
      formEditarGasto.querySelectorAll('input').forEach((el) => {
        if (!el.checkValidity()) el.dispatchEvent(new Event('invalid', { cancelable: true }));
      });
      firstInvalid?.focus();
      return;
    }

    const id = document.getElementById('editar-gasto-id').value;
    const fecha = document.getElementById('editar-gasto-fecha').value;
    const concepto = editConceptoInput.value.trim();

    btnConfirmarEditarGasto.disabled = true;
    btnConfirmarEditarGasto.textContent = 'Guardando...';

    try {
      const result = await editarGasto({ id, fecha, concepto, monto: parsedAmount });
      formEditarGasto.reset();
      resetFormValidation(formEditarGasto);
      dialogEditarGasto.close('confirm');
      updateConnectivityUI();
      renderAll();
      showToast(
        result.offline
          ? 'Cambios guardados sin conexión. Se sincronizarán al volver la señal.'
          : 'Gasto actualizado correctamente.'
      );
    } catch (err) {
      showErrorBanner(err.message || 'No se pudo actualizar el gasto.');
    } finally {
      btnConfirmarEditarGasto.disabled = false;
      btnConfirmarEditarGasto.textContent = 'Guardar Cambios';
    }
  });

  // Submit: Nuevo Lote
  const formNuevoLote = document.getElementById('form-nuevo-lote');
  const nuevoLoteInput = document.getElementById('nuevo-lote-nombre');
  const nuevoLoteErrorText = document.getElementById('nuevo-lote-error-text');

  nuevoLoteInput.addEventListener('input', () => {
    nuevoLoteInput.setCustomValidity('');
    nuevoLoteErrorText.textContent = 'Ingresa un nombre válido y que no esté duplicado.';
  });

  formNuevoLote.addEventListener('submit', (e) => {
    e.preventDefault();

    const cleanName = nuevoLoteInput.value.trim().replace(/\s+/g, ' ');
    const duplicate = getAllLotes().some((l) => l.toLowerCase() === cleanName.toLowerCase());

    if (!cleanName) {
      nuevoLoteErrorText.textContent = 'Escribe el nombre del lote.';
      nuevoLoteInput.setCustomValidity('Escribe el nombre del lote.');
    } else if (duplicate) {
      nuevoLoteErrorText.textContent = `Ya existe un lote llamado "${cleanName}".`;
      nuevoLoteInput.setCustomValidity(`Ya existe un lote llamado "${cleanName}".`);
    } else {
      nuevoLoteInput.setCustomValidity('');
    }

    if (!formNuevoLote.checkValidity()) {
      nuevoLoteInput.dispatchEvent(new Event('invalid', { cancelable: true }));
      nuevoLoteInput.focus();
      return;
    }

    try {
      const createdName = addCustomLote(cleanName);
      formNuevoLote.reset();
      resetFormValidation(formNuevoLote);
      dialogNuevoLote.close('confirm');
      renderAll();
      showToast(`Lote "${createdName}" agregado. Ya puedes iniciar una siembra.`);
    } catch (err) {
      nuevoLoteErrorText.textContent = err.message;
      nuevoLoteInput.setCustomValidity(err.message);
      nuevoLoteInput.dispatchEvent(new Event('invalid', { cancelable: true }));
      nuevoLoteInput.focus();
    }
  });

  // Submit: Renombrar Lote
  const formEditarLote = document.getElementById('form-editar-lote');
  const btnConfirmarEditarLote = document.getElementById('btn-confirmar-editar-lote');
  const editarLoteNuevoInput = document.getElementById('editar-lote-nuevo');
  const editarLoteErrorText = document.getElementById('editar-lote-error-text');

  editarLoteNuevoInput.addEventListener('input', () => {
    editarLoteNuevoInput.setCustomValidity('');
    editarLoteErrorText.textContent = 'Ingresa un nombre válido y que no esté duplicado.';
  });

  formEditarLote.addEventListener('submit', async (e) => {
    e.preventDefault();

    const oldLote = document.getElementById('editar-lote-actual').value;
    const cleanNew = editarLoteNuevoInput.value.trim().replace(/\s+/g, ' ');
    const duplicate = getAllLotes().some(
      (l) => l.toLowerCase() === cleanNew.toLowerCase() && l !== oldLote
    );

    if (!cleanNew) {
      editarLoteErrorText.textContent = 'Escribe el nuevo nombre del lote.';
      editarLoteNuevoInput.setCustomValidity('Escribe el nuevo nombre del lote.');
    } else if (duplicate) {
      editarLoteErrorText.textContent = `Ya existe un lote llamado "${cleanNew}".`;
      editarLoteNuevoInput.setCustomValidity(`Ya existe un lote llamado "${cleanNew}".`);
    } else {
      editarLoteNuevoInput.setCustomValidity('');
    }

    if (!formEditarLote.checkValidity()) {
      editarLoteNuevoInput.dispatchEvent(new Event('invalid', { cancelable: true }));
      editarLoteNuevoInput.focus();
      return;
    }

    btnConfirmarEditarLote.disabled = true;
    btnConfirmarEditarLote.textContent = 'Guardando...';

    try {
      const result = await renombrarLote(oldLote, cleanNew);
      formEditarLote.reset();
      resetFormValidation(formEditarLote);
      dialogEditarLote.close('confirm');
      updateConnectivityUI();
      renderAll();
      showToast(
        result.offline
          ? `Lote renombrado a "${cleanNew}" sin conexión. Se sincronizará al volver la señal.`
          : `Lote renombrado a "${cleanNew}".`
      );
    } catch (err) {
      showErrorBanner(err.message || 'No se pudo renombrar el lote.');
    } finally {
      btnConfirmarEditarLote.disabled = false;
      btnConfirmarEditarLote.textContent = 'Guardar Nombre';
    }
  });

  // Submit: Iniciar Siembra
  const formIniciar = document.getElementById('form-iniciar-siembra');
  const btnConfirmarIniciar = document.getElementById('btn-confirmar-iniciar');
  const iniciarCampanaInput = document.getElementById('iniciar-campana');

  iniciarCampanaInput.addEventListener('input', () => {
    iniciarCampanaInput.setCustomValidity('');
  });

  formIniciar.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (!iniciarCampanaInput.value.trim()) {
      iniciarCampanaInput.setCustomValidity('Escribe el nombre de la campaña.');
    } else {
      iniciarCampanaInput.setCustomValidity('');
    }

    if (!formIniciar.checkValidity()) {
      const firstInvalid = formIniciar.querySelector(':invalid');
      formIniciar.querySelectorAll('input').forEach((el) => {
        if (!el.checkValidity()) {
          el.dispatchEvent(new Event('invalid', { cancelable: true }));
        }
      });
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    const lote = document.getElementById('iniciar-lote').value;
    const campana = iniciarCampanaInput.value.trim();
    const fecha_inicio = document.getElementById('iniciar-fecha').value;

    btnConfirmarIniciar.disabled = true;
    btnConfirmarIniciar.textContent = 'Iniciando...';

    try {
      const result = await iniciarSiembra({ lote, campana, fecha_inicio });
      state.selectedLoteForExpense = lote;
      formIniciar.reset();
      resetFormValidation(formIniciar);
      dialogIniciar.close('confirm');
      updateConnectivityUI();
      renderAll();
      showToast(
        result.offline
          ? `Siembra "${campana}" iniciada sin conexión en ${lote}.`
          : `Siembra "${campana}" iniciada en ${lote}.`
      );
    } catch (err) {
      showErrorBanner(err.message || 'No se pudo iniciar la siembra.');
    } finally {
      btnConfirmarIniciar.disabled = false;
      btnConfirmarIniciar.textContent = 'Iniciar Siembra';
    }
  });

  // Submit: Cerrar Siembra
  const formCerrar = document.getElementById('form-cerrar-siembra');
  const btnConfirmarCerrar = document.getElementById('btn-confirmar-cerrar');
  const cerrarFechaInput = document.getElementById('cerrar-fecha');

  cerrarFechaInput.addEventListener('input', () => {
    cerrarFechaInput.setCustomValidity('');
  });

  formCerrar.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (
      closingTargetSiembra?.fecha_inicio &&
      cerrarFechaInput.value &&
      cerrarFechaInput.value < closingTargetSiembra.fecha_inicio
    ) {
      cerrarFechaInput.setCustomValidity('La fecha de cierre no puede ser anterior al inicio.');
    } else {
      cerrarFechaInput.setCustomValidity('');
    }

    if (!formCerrar.checkValidity()) {
      const firstInvalid = formCerrar.querySelector(':invalid');
      formCerrar.querySelectorAll('input').forEach((el) => {
        if (!el.checkValidity()) {
          el.dispatchEvent(new Event('invalid', { cancelable: true }));
        }
      });
      if (firstInvalid) firstInvalid.focus();
      return;
    }

    const siembraId = document.getElementById('cerrar-siembra-id').value;
    const fecha_cierre = cerrarFechaInput.value;

    btnConfirmarCerrar.disabled = true;
    btnConfirmarCerrar.textContent = 'Cerrando...';

    try {
      const result = await cerrarSiembra({ siembraId, fecha_cierre });
      formCerrar.reset();
      resetFormValidation(formCerrar);
      dialogCerrar.close('confirm');
      updateConnectivityUI();
      renderAll();
      showToast(
        result.offline
          ? 'Siembra cerrada sin conexión. Se sincronizará al volver la señal.'
          : 'Siembra cerrada y guardada en el historial.'
      );
    } catch (err) {
      showErrorBanner(err.message || 'No se pudo cerrar la siembra.');
    } finally {
      btnConfirmarCerrar.disabled = false;
      btnConfirmarCerrar.textContent = 'Confirmar Cierre';
    }
  });
}

// ==================== REGISTRO DE SERVICE WORKER E INICIO ====================
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignorar si se abre vía file:// en pruebas locales sin servidor
      });
    });
  }
}

function initApp() {
  loadLocalStorage();
  hideErrorBanner();

  document.getElementById('gasto-fecha').value = getLocalTodayISO();

  setupDeferredValidation();
  setupDialogs();
  setupForms();

  document.getElementById('btn-nuevo-lote').addEventListener('click', openNuevoLoteDialog);
  document.getElementById('nav-btn-inicio').addEventListener('click', () => switchTab('inicio'));
  document.getElementById('nav-btn-historial').addEventListener('click', () => switchTab('historial'));
  document.getElementById('btn-sync-header').addEventListener('click', () => syncAndRefresh({ showFeedback: true }));
  document.getElementById('btn-sync-banner').addEventListener('click', () => syncAndRefresh({ showFeedback: true }));
  document.getElementById('btn-dismiss-error').addEventListener('click', hideErrorBanner);

  window.addEventListener('online', () => {
    updateConnectivityUI();
    syncAndRefresh({ showFeedback: true });
  });

  window.addEventListener('offline', () => {
    updateConnectivityUI();
    showToast('Sin señal. Trabajando en modo sin conexión.');
  });

  updateConnectivityUI();
  renderAll();
  registerServiceWorker();
  syncAndRefresh({ showFeedback: false });
}

initApp();