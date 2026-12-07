import {
  supabaseClient,
  state,
  isNetworkError,
  saveCacheToLocal,
  saveQueueToLocal
} from './config.js';
import { showToast, showErrorBanner, hideErrorBanner } from './ui-helpers.js';

export function updateConnectivityUI() {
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
          if (String(g.siembra_id) === String(item.tempId)) g.siembra_id = data.id;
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
        .update({ fecha_cierre: item.payload.fecha_cierre, estado: 'Cerrada' })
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
    } else if (item.type === 'DELETE_SIEMBRA') {
      const resolvedSiembraId = tempIdMap.get(String(item.payload.id)) ?? item.payload.id;
      const { error } = await supabaseClient
        .from('siembras')
        .delete()
        .eq('id', resolvedSiembraId);

      if (error) {
        if (isNetworkError(error)) throw error;
        throw new Error(`Error al sincronizar eliminación de siembra: ${error.message}`);
      }
    } else if (item.type === 'RENAME_LOTE') {
      const [resS, resG] = await Promise.all([
        supabaseClient.from('siembras').update({ lote: item.payload.newLote }).eq('lote', item.payload.oldLote),
        supabaseClient.from('gastos').update({ lote: item.payload.newLote }).eq('lote', item.payload.oldLote)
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
    } else if (item.type === 'DELETE_SIEMBRA') {
      mergedSiembras = mergedSiembras.filter((s) => String(s.id) !== String(item.payload.id));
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

export async function syncAndRefresh({ showFeedback = false, onRender } = {}) {
  if (state.isSyncing) return;

  if (!supabaseClient) {
    showErrorBanner('No se pudo cargar el cliente de Supabase. Usando datos locales en caché.');
    updateConnectivityUI();
    onRender?.();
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
    onRender?.();
  }
}