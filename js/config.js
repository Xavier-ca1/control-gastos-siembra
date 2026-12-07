// ==================== CONFIGURACIÓN DE SUPABASE ====================
export const SUPABASE_URL = 'https://shfxzpcdgnjtgmhebvhz.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_8a4vIO8hYEggldpp-aYJAQ_bPEUSVIO';

export const DEFAULT_BASE_LOTES = ['Lote 1', 'Lote 2', 'Lote 3'];
export const STORAGE_CACHE_KEY = 'cgs_cache_v1';
export const STORAGE_QUEUE_KEY = 'cgs_queue_v1';
export const STORAGE_CUSTOM_LOTES_KEY = 'cgs_custom_lotes_v1';
export const STORAGE_HIDDEN_LOTES_KEY = 'cgs_hidden_lotes_v1';

export const supabaseClient = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY)
  : null;

// ==================== ESTADO EN MEMORIA ====================
export const state = {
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
export function getLocalTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatLocalDate(isoDate) {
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

export function formatMoney(amount) {
  const value = Number(amount);
  return currencyFormatter.format(Number.isFinite(value) ? value : 0);
}

export function parseDecimalAmount(rawValue) {
  if (typeof rawValue !== 'string') return NaN;
  const normalized = rawValue.trim().replace(/\s+/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return NaN;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : NaN;
}

export function generateTempId(prefix = 'temp') {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return `${prefix}_${window.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function isNetworkError(err) {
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

// ==================== PERSISTENCIA LOCAL ====================
export function loadLocalStorage() {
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

export function saveCacheToLocal() {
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

export function saveQueueToLocal() {
  try {
    localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(state.queue));
  } catch {
    // Ignorar cuota excedida
  }
}

export function saveCustomLotesToLocal() {
  try {
    localStorage.setItem(STORAGE_CUSTOM_LOTES_KEY, JSON.stringify(state.customLotes));
  } catch {
    // Ignorar cuota excedida
  }
}

export function saveHiddenLotesToLocal() {
  try {
    localStorage.setItem(STORAGE_HIDDEN_LOTES_KEY, JSON.stringify(state.hiddenBaseLotes));
  } catch {
    // Ignorar cuota excedida
  }
}

// ==================== SELECTORES DE NEGOCIO ====================
export function getAllLotes() {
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
    if (!hiddenLower.has(base.toLowerCase())) addUnique(base);
  });
  state.customLotes.forEach(addUnique);
  state.siembras.forEach((s) => addUnique(s.lote));

  return result;
}

export function getActiveSiembraForLote(lote) {
  return state.siembras.find((s) => s.lote === lote && s.estado === 'Activa') || null;
}

export function getSiembrasForLote(lote) {
  return state.siembras.filter((s) => s.lote === lote);
}

export function getExpensesForSiembra(siembraId) {
  const targetId = String(siembraId);
  return state.gastos
    .filter((g) => String(g.siembra_id) === targetId)
    .sort((a, b) => {
      const dateCmp = String(b.fecha || '').localeCompare(String(a.fecha || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
}

export function getTotalForSiembra(siembraId) {
  return getExpensesForSiembra(siembraId).reduce((sum, item) => sum + (Number(item.monto) || 0), 0);
}

export function getActiveSiembras() {
  return state.siembras.filter((s) => s.estado === 'Activa');
}