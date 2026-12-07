import {
  state,
  loadLocalStorage,
  getLocalTodayISO,
  formatLocalDate,
  formatMoney,
  parseDecimalAmount,
  getAllLotes,
  getActiveSiembraForLote,
  getTotalForSiembra
} from './config.js';
import {
  setupDeferredValidation,
  resetFormValidation,
  syncAria,
  showToast,
  showErrorBanner,
  hideErrorBanner
} from './ui-helpers.js';
import { updateConnectivityUI, syncAndRefresh } from './sync.js';
import {
  addCustomLote,
  iniciarSiembra,
  cerrarSiembra,
  eliminarSiembraVacia,
  registrarGasto,
  editarGasto,
  eliminarGasto,
  renombrarLote,
  eliminarLoteVacio
} from './operations.js';
import { registerModalHandlers, renderAll, switchTab } from './views.js';

// ==================== REFERENCIAS A MODALES ====================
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

function openEliminarSiembraDialog(siembra) {
  document.getElementById('dialog-eliminar-title').textContent = 'Eliminar Registro de Siembra';
  document.getElementById('dialog-eliminar-desc').textContent =
    `¿Estás seguro de que deseas eliminar el historial de "${siembra.campana}" en ${siembra.lote}? Como tiene 0 gastos, se borrará permanentemente.`;

  pendingDeleteAction = async () => {
    const result = await eliminarSiembraVacia(siembra.id);
    updateConnectivityUI();
    renderAll();
    showToast(
      result.offline
        ? 'Registro de siembra eliminado sin conexión. Se sincronizará al volver la señal.'
        : 'Registro de siembra eliminado del historial.'
    );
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
  document.getElementById('cerrar-resumen-inicio').textContent = `Fecha de inicio: ${formatLocalDate(siembra.fecha_inicio)}`;
  document.getElementById('cerrar-resumen-total').textContent = `Total acumulado: ${formatMoney(total)}`;

  const fechaCierreInput = document.getElementById('cerrar-fecha');
  fechaCierreInput.min = siembra.fecha_inicio || '';
  fechaCierreInput.value = getLocalTodayISO();
  dialogCerrar.showModal();
}

function setupDialogs() {
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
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
  montoInput.addEventListener('input', () => montoInput.setCustomValidity(''));

  // Submit: Registrar Gasto
  const expenseForm = document.getElementById('expense-form');
  const submitGastoBtn = document.getElementById('btn-submit-gasto');
  const loteErrorEl = document.getElementById('lote-error');

  expenseForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const activeLotes = getAllLotes().filter((lote) => Boolean(getActiveSiembraForLote(lote)));
    const loteValid = Boolean(state.selectedLoteForExpense && activeLotes.includes(state.selectedLoteForExpense));
    loteErrorEl.hidden = loteValid;

    const parsedAmount = parseDecimalAmount(montoInput.value);
    montoInput.setCustomValidity(Number.isNaN(parsedAmount) ? 'Ingresa un monto numérico válido mayor a 0.' : '');
    conceptoInput.setCustomValidity(!conceptoInput.value.trim() ? 'Indica el concepto del gasto.' : '');

    if (!loteValid || !expenseForm.checkValidity()) {
      const firstInvalid = expenseForm.querySelector(':invalid');
      expenseForm.querySelectorAll('input, select, textarea').forEach((el) => {
        if (!el.checkValidity()) el.dispatchEvent(new Event('invalid', { cancelable: true }));
      });
      if (!loteValid) document.querySelector('#expense-lote-options [role="radio"]:not(:disabled)')?.focus();
      else firstInvalid?.focus();
      return;
    }

    const lote = state.selectedLoteForExpense;
    const fecha = document.getElementById('gasto-fecha').value;
    const concepto = conceptoInput.value.trim();

    submitGastoBtn.disabled = true;
    submitGastoBtn.textContent = 'Guardando...';

    try {
      const result = await registrarGasto({ lote, fecha, concepto, monto: parsedAmount });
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
    editMontoInput.setCustomValidity(Number.isNaN(parsedAmount) ? 'Ingresa un monto numérico válido mayor a 0.' : '');
    editConceptoInput.setCustomValidity(!editConceptoInput.value.trim() ? 'Indica el concepto del gasto.' : '');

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
    const duplicate = getAllLotes().some((l) => l.toLowerCase() === cleanNew.toLowerCase() && l !== oldLote);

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

  iniciarCampanaInput.addEventListener('input', () => iniciarCampanaInput.setCustomValidity(''));

  formIniciar.addEventListener('submit', async (e) => {
    e.preventDefault();

    iniciarCampanaInput.setCustomValidity(!iniciarCampanaInput.value.trim() ? 'Escribe el nombre de la campaña.' : '');

    if (!formIniciar.checkValidity()) {
      const firstInvalid = formIniciar.querySelector(':invalid');
      formIniciar.querySelectorAll('input').forEach((el) => {
        if (!el.checkValidity()) el.dispatchEvent(new Event('invalid', { cancelable: true }));
      });
      firstInvalid?.focus();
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

  cerrarFechaInput.addEventListener('input', () => cerrarFechaInput.setCustomValidity(''));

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
        if (!el.checkValidity()) el.dispatchEvent(new Event('invalid', { cancelable: true }));
      });
      firstInvalid?.focus();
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

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

function initApp() {
  loadLocalStorage();
  hideErrorBanner();

  document.getElementById('gasto-fecha').value = getLocalTodayISO();

  registerModalHandlers({
    openEditarLoteDialog,
    openEliminarLoteDialog,
    openEditarGastoDialog,
    openEliminarGastoDialog,
    openEliminarSiembraDialog,
    openIniciarDialog,
    openCerrarDialog
  });

  setupDeferredValidation();
  setupDialogs();
  setupForms();

  document.getElementById('btn-nuevo-lote').addEventListener('click', openNuevoLoteDialog);
  document.getElementById('nav-btn-inicio').addEventListener('click', () => switchTab('inicio'));
  document.getElementById('nav-btn-historial').addEventListener('click', () => switchTab('historial'));
  document.getElementById('btn-sync-header').addEventListener('click', () => syncAndRefresh({ showFeedback: true, onRender: renderAll }));
  document.getElementById('btn-sync-banner').addEventListener('click', () => syncAndRefresh({ showFeedback: true, onRender: renderAll }));
  document.getElementById('btn-dismiss-error').addEventListener('click', hideErrorBanner);

  window.addEventListener('online', () => {
    updateConnectivityUI();
    syncAndRefresh({ showFeedback: true, onRender: renderAll });
  });

  window.addEventListener('offline', () => {
    updateConnectivityUI();
    showToast('Sin señal. Trabajando en modo sin conexión.');
  });

  updateConnectivityUI();
  renderAll();
  registerServiceWorker();
  syncAndRefresh({ showFeedback: false, onRender: renderAll });
}

initApp();