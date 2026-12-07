import {
  state,
  formatLocalDate,
  formatMoney,
  getAllLotes,
  getActiveSiembraForLote,
  getSiembrasForLote,
  getExpensesForSiembra,
  getTotalForSiembra,
  getActiveSiembras
} from './config.js';
import { createEl } from './ui-helpers.js';

let modalHandlers = {};

export function registerModalHandlers(handlers) {
  modalHandlers = handlers;
}

export function renderSummaryAndLotes() {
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
        createEl('span', 'px-2 py-0.5 rounded-full bg-green-100 text-green-800 text-xs font-bold', 'Activa')
      );
      if (active.pendingSync) {
        titleLine.append(
          createEl('span', 'px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-xs font-semibold', 'Pendiente sync')
        );
      }
      infoCol.append(titleLine);
      infoCol.append(createEl('p', 'text-sm font-semibold text-gray-800 truncate', active.campana));
      infoCol.append(createEl('p', 'text-xs text-gray-500', `Inicio: ${formatLocalDate(active.fecha_inicio)}`));
    } else {
      titleLine.append(
        createEl('span', 'px-2 py-0.5 rounded-full bg-stone-100 text-stone-600 text-xs font-semibold', 'Sin siembra activa')
      );
      infoCol.append(titleLine);
      infoCol.append(createEl('p', 'text-xs text-gray-500', 'Disponible para iniciar una nueva campaña.'));
    }

    topRow.append(infoCol);

    if (active) {
      const totalLote = getTotalForSiembra(active.id);
      const totalBox = createEl('div', 'text-right shrink-0');
      totalBox.append(createEl('p', 'text-[11px] uppercase font-semibold text-gray-500', 'Acumulado'));
      totalBox.append(createEl('p', 'text-lg font-extrabold text-green-800 tabular-nums', formatMoney(totalLote)));
      topRow.append(totalBox);
    }

    card.append(topRow);

    const actionsRow = createEl('div', 'flex items-center justify-between gap-2 flex-wrap pt-1');
    const manageGroup = createEl('div', 'flex items-center gap-1.5');

    const renameBtn = createEl(
      'button',
      'px-3 py-2 rounded-xl border border-stone-300 bg-stone-50 hover:bg-stone-100 text-gray-700 text-xs font-semibold transition-colors',
      'Renombrar'
    );
    renameBtn.type = 'button';
    renameBtn.addEventListener('click', () => modalHandlers.openEditarLoteDialog?.(lote));
    manageGroup.append(renameBtn);

    if (!hasHistory) {
      const deleteLoteBtn = createEl(
        'button',
        'px-3 py-2 rounded-xl border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors',
        'Eliminar'
      );
      deleteLoteBtn.type = 'button';
      deleteLoteBtn.addEventListener('click', () => modalHandlers.openEliminarLoteDialog?.(lote));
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
      closeBtn.addEventListener('click', () => modalHandlers.openCerrarDialog?.(active));
      actionsRow.append(closeBtn);
    } else {
      const startBtn = createEl(
        'button',
        'px-4 py-2.5 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-bold transition-colors',
        '+ Iniciar Siembra'
      );
      startBtn.type = 'button';
      startBtn.addEventListener('click', () => modalHandlers.openIniciarDialog?.(lote));
      actionsRow.append(startBtn);
    }

    card.append(actionsRow);
    return card;
  });

  container.replaceChildren(...cards);
}

export function renderExpenseFormLoteOptions() {
  const allLotes = getAllLotes();
  const activeSiembras = getActiveSiembras();
  const activeLotes = allLotes.filter((lote) => activeSiembras.some((s) => s.lote === lote));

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
        state.selectedLoteForExpense = radioButtons[nextIdx].lote;
        loteErrorEl.hidden = true;
        renderExpenseFormLoteOptions();
        optionsContainer.querySelector('[role="radio"][aria-checked="true"]')?.focus();
      });
    }

    return btn;
  });

  optionsContainer.replaceChildren(...nodes);
}

export function renderRecentActiveExpenses() {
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
    const li = createEl('li', 'rounded-xl bg-white border border-stone-200 p-3.5 shadow-sm space-y-2.5');

    const topRow = createEl('div', 'flex items-start justify-between gap-3');
    const left = createEl('div', 'min-w-0 space-y-0.5');
    const titleRow = createEl('div', 'flex items-center flex-wrap gap-1.5');
    titleRow.append(createEl('span', 'text-sm font-bold text-gray-900', g.concepto));
    if (g.pendingSync) {
      titleRow.append(
        createEl('span', 'px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold', 'Pendiente sync')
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
    editBtn.addEventListener('click', () => modalHandlers.openEditarGastoDialog?.(g));

    const delBtn = createEl(
      'button',
      'px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition-colors',
      'Eliminar'
    );
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => modalHandlers.openEliminarGastoDialog?.(g));

    actionRow.append(editBtn, delBtn);
    li.append(topRow, actionRow);
    return li;
  });

  listEl.replaceChildren(...items);
}

function renderFilterControls() {
  const loteFilters = ['Todos', ...getAllLotes()];
  if (!loteFilters.includes(state.filterLote)) state.filterLote = 'Todos';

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

export function renderHistoryView() {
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

    const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chevron.setAttribute('viewBox', '0 0 24 24');
    chevron.setAttribute('fill', 'none');
    chevron.setAttribute('stroke', 'currentColor');
    chevron.setAttribute('stroke-width', '2');
    chevron.setAttribute('aria-hidden', 'true');
    chevron.setAttribute(
      'class',
      `w-5 h-5 text-gray-500 shrink-0 transition-transform ${isExpanded ? 'rotate-180' : ''}`
    );
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'm6 9 6 6 6-6');
    chevron.append(path);
    row2.append(chevron);

    const cierreText = siembra.fecha_cierre ? formatLocalDate(siembra.fecha_cierre) : 'En curso';
    const row3 = createEl('div', 'w-full flex items-center justify-between gap-2 text-xs text-gray-600');
    row3.append(createEl('span', '', `Inicio: ${formatLocalDate(siembra.fecha_inicio)} · Cierre: ${cierreText}`));
    row3.append(
      createEl(
        'span',
        'font-semibold text-green-800 shrink-0',
        expenses.length === 1 ? '1 gasto' : `${expenses.length} gastos`
      )
    );

    toggleBtn.append(row1, row2, row3);
    toggleBtn.addEventListener('click', () => {
      if (state.expandedSiembras.has(key)) state.expandedSiembras.delete(key);
      else state.expandedSiembras.add(key);
      renderHistoryView();
    });

    headingWrap.append(toggleBtn);
    li.append(headingWrap);

    const detailPanel = createEl('div', 'border-t border-stone-200 bg-stone-50/70 p-4');
    detailPanel.id = detailId;
    detailPanel.hidden = !isExpanded;

    if (expenses.length === 0) {
      const emptyBox = createEl('div', 'flex flex-col items-center gap-2.5 py-2 text-center');
      emptyBox.append(
        createEl('p', 'text-xs text-gray-500', 'Esta siembra no tiene gastos registrados.')
      );
      const delSiembraBtn = createEl(
        'button',
        'px-3.5 py-2 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 text-xs font-bold transition-colors',
        'Eliminar registro de siembra'
      );
      delSiembraBtn.type = 'button';
      delSiembraBtn.addEventListener('click', () => modalHandlers.openEliminarSiembraDialog?.(siembra));
      emptyBox.append(delSiembraBtn);
      detailPanel.append(emptyBox);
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
            createEl('span', 'px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold', 'Pendiente')
          );
        }
        infoDiv.append(cRow);
        infoDiv.append(createEl('p', 'text-xs text-gray-500 tabular-nums', formatLocalDate(g.fecha)));

        const rightCol = createEl('div', 'flex flex-col items-end gap-1.5 shrink-0');
        rightCol.append(createEl('span', 'text-sm font-extrabold text-gray-900 tabular-nums', formatMoney(g.monto)));

        const btnsDiv = createEl('div', 'flex items-center gap-1.5');
        const editBtn = createEl(
          'button',
          'px-2.5 py-1 rounded-lg border border-stone-300 bg-stone-50 hover:bg-stone-100 text-gray-700 text-xs font-semibold',
          'Editar'
        );
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => modalHandlers.openEditarGastoDialog?.(g));

        const delBtn = createEl(
          'button',
          'px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold',
          'Eliminar'
        );
        delBtn.type = 'button';
        delBtn.addEventListener('click', () => modalHandlers.openEliminarGastoDialog?.(g));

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

export function renderAll() {
  renderSummaryAndLotes();
  renderExpenseFormLoteOptions();
  renderRecentActiveExpenses();
  if (state.activeTab === 'historial') {
    renderHistoryView();
  }
}

export function switchTab(tab) {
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