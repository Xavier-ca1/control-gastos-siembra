import {
  DEFAULT_BASE_LOTES,
  supabaseClient,
  state,
  generateTempId,
  isNetworkError,
  getAllLotes,
  getActiveSiembraForLote,
  getSiembrasForLote,
  getExpensesForSiembra,
  saveCacheToLocal,
  saveQueueToLocal,
  saveCustomLotesToLocal,
  saveHiddenLotesToLocal
} from './config.js';

export function addCustomLote(rawName) {
  const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!cleanName) throw new Error('Ingresa un nombre válido para el lote.');

  const existing = getAllLotes();
  if (existing.some((l) => l.toLowerCase() === cleanName.toLowerCase())) {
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

export async function iniciarSiembra({ lote, campana, fecha_inicio }) {
  if (getActiveSiembraForLote(lote)) {
    throw new Error(`${lote} ya tiene una siembra activa.`);
  }

  if (supabaseClient && navigator.onLine) {
    try {
      const { data, error } = await supabaseClient
        .from('siembras')
        .insert([{ lote, campana, fecha_inicio, fecha_cierre: null, estado: 'Activa' }])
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

export async function cerrarSiembra({ siembraId, fecha_cierre }) {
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

      state.siembras = state.siembras.map((s) => (String(s.id) === String(target.id) ? data : s));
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

export async function eliminarSiembraVacia(id) {
  const target = state.siembras.find((s) => String(s.id) === String(id));
  if (!target) throw new Error('No se encontró la siembra a eliminar.');

  if (getExpensesForSiembra(target.id).length > 0) {
    throw new Error('No se puede eliminar una siembra que aún tiene gastos registrados.');
  }

  const isTemp = String(id).startsWith('siembra_');

  if (supabaseClient && navigator.onLine && !isTemp) {
    try {
      const { error } = await supabaseClient
        .from('siembras')
        .delete()
        .eq('id', target.id);

      if (error) throw error;

      state.siembras = state.siembras.filter((s) => String(s.id) !== String(target.id));
      state.expandedSiembras.delete(String(target.id));
      state.lastSyncAt = new Date().toISOString();
      saveCacheToLocal();
      return { offline: false };
    } catch (err) {
      if (!isNetworkError(err)) throw err;
    }
  }

  if (isTemp) {
    state.queue = state.queue.filter(
      (q) =>
        String(q.tempId) !== String(target.id) &&
        String(q.payload?.siembra_id) !== String(target.id)
    );
  } else {
    state.queue.push({
      queueId: generateTempId('q'),
      type: 'DELETE_SIEMBRA',
      payload: { id: target.id },
      createdAt: new Date().toISOString()
    });
  }

  state.siembras = state.siembras.filter((s) => String(s.id) !== String(target.id));
  state.expandedSiembras.delete(String(target.id));
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

export async function registrarGasto({ lote, fecha, concepto, monto }) {
  const activeSiembra = getActiveSiembraForLote(lote);
  if (!activeSiembra) throw new Error(`El lote "${lote}" no tiene una siembra activa.`);

  const isTempSiembra = String(activeSiembra.id).startsWith('siembra_');

  if (supabaseClient && navigator.onLine && !isTempSiembra) {
    try {
      const { data, error } = await supabaseClient
        .from('gastos')
        .insert([{ siembra_id: activeSiembra.id, lote, fecha, concepto, monto }])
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
    payload: { siembra_id: activeSiembra.id, lote, fecha, concepto, monto },
    createdAt: new Date().toISOString()
  });
  state.gastos = [localGasto, ...state.gastos];
  saveQueueToLocal();
  saveCacheToLocal();
  return { offline: true };
}

export async function editarGasto({ id, fecha, concepto, monto }) {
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

      state.gastos = state.gastos.map((g) => (String(g.id) === String(target.id) ? data : g));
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

export async function eliminarGasto(id) {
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

export async function renombrarLote(oldLote, rawNewLote) {
  const newLote = String(rawNewLote || '').trim().replace(/\s+/g, ' ');
  if (!newLote) throw new Error('Escribe el nuevo nombre del lote.');

  const duplicate = getAllLotes().some(
    (l) => l.toLowerCase() === newLote.toLowerCase() && l !== oldLote
  );
  if (duplicate) throw new Error(`Ya existe un lote llamado "${newLote}".`);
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

  state.siembras = state.siembras.map((s) => (s.lote === oldLote ? { ...s, lote: newLote } : s));
  state.gastos = state.gastos.map((g) => (g.lote === oldLote ? { ...g, lote: newLote } : g));

  if (DEFAULT_BASE_LOTES.includes(oldLote) && !state.hiddenBaseLotes.includes(oldLote)) {
    state.hiddenBaseLotes = [...state.hiddenBaseLotes, oldLote];
  }
  state.hiddenBaseLotes = state.hiddenBaseLotes.filter(
    (l) => l.toLowerCase() !== newLote.toLowerCase()
  );
  saveHiddenLotesToLocal();

  state.customLotes = state.customLotes.filter((l) => l !== oldLote);
  if (!DEFAULT_BASE_LOTES.includes(newLote)) state.customLotes.push(newLote);
  saveCustomLotesToLocal();

  if (state.selectedLoteForExpense === oldLote) state.selectedLoteForExpense = newLote;
  if (state.filterLote === oldLote) state.filterLote = newLote;
  saveCacheToLocal();

  return { offline, newLote };
}

export function eliminarLoteVacio(lote) {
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