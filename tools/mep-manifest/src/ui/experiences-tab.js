import {
  MANIFEST_TYPES, EXECUTION_ORDERS, CONSENT_TYPES,
} from '../data/manifest-model.js';
import { getActions, isExtendedAction, getExtendedActionColor } from '../data/actions-registry.js';
import {
  createResizableTh, attachColumnDragReorder, attachRowDragReorder, attachRowResize,
  createTextCell, createInputCell,
  showAddColumnDialog, showDeleteColumnDialog, showRenameColumnDialog,
} from './grid-helpers.js';
import { showToast } from './toast.js';

// Maps action name → CSS class for the action <td> left-border accent
const ACTION_CSS_MAP = {
  remove: 'action-remove',
  replace: 'action-replace',
  insertBefore: 'action-insertbefore',
  insertAfter: 'action-insertafter',
  prependToSection: 'action-prependtosection',
  appendToSection: 'action-appendtosection',
  replacePage: 'action-replacepage',
  useBlockCode: 'action-useblockcode',
  insertScript: 'action-insertscript',
  updateMetadata: 'action-updatemetadata',
};

// Maps action name → CSS class applied to the entire <tr> for row background
const ROW_CSS_MAP = {
  remove: 'row-remove',
  replace: 'row-replace',
  insertBefore: 'row-insertbefore',
  insertAfter: 'row-insertafter',
  prependToSection: 'row-prependtosection',
  appendToSection: 'row-appendtosection',
  replacePage: 'row-replacepage',
  useBlockCode: 'row-useblockcode',
  insertScript: 'row-insertscript',
  updateMetadata: 'row-updatemetadata',
};

function isDuplicateColumnName(model, name, excludeIdx = -1) {
  const trimmed = name.trim().toLowerCase();
  return model.experiences.columns.some(
    (c, i) => i !== excludeIdx && c.name.toLowerCase() === trimmed,
  );
}

/**
 * Renders the Experiences tab — includes an inline info bar at the top
 * (Manifest Type, Execution Order, Override Name) followed by the main grid.
 */
export function renderExperiencesTab(container, model) {
  const wrap = document.createElement('div');
  wrap.className = 'mep-tab-content';
  wrap.id = 'tab-experiences';
  let clipboard = null;
  let activeMenu = null;
  let openColumnDialog;
  let pendingScroll = null;

  function isGridTextField(target) {
    return target.matches('textarea, input') && target.closest('.mep-grid-wrapper');
  }

  wrap.addEventListener('focusin', (event) => {
    if (isGridTextField(event.target)) model.beginExperienceEdit();
  });
  wrap.addEventListener('focusout', (event) => {
    if (isGridTextField(event.target)) model.endExperienceEdit();
  });
  wrap.addEventListener('input', (event) => {
    if (isGridTextField(event.target)) model.beginExperienceEdit();
  }, true);

  function openActions(anchor, kind, idx, refreshFn) {
    document.activeElement?.blur();
    if (activeMenu) activeMenu.remove();
    const isColumn = kind === 'column';
    const label = isColumn ? 'Column' : 'Row';
    const menu = document.createElement('div');
    menu.className = 'mep-grid-menu';
    menu.setAttribute('popover', 'auto');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', `${label} actions`);
    const actions = [
      {
        label: `Copy ${label}`,
        run: () => {
          clipboard = {
            kind,
            data: isColumn ? model.copyColumn(idx) : model.copyRow(idx),
          };
          showToast('success', `${label} copied`);
        },
      },
      {
        label: `Paste ${label}`,
        disabled: clipboard?.kind !== kind,
        run: () => {
          if (isColumn) model.pasteColumn(idx, clipboard.data);
          else model.pasteRow(idx, clipboard.data);
          refreshFn({ focusTarget: { kind, idx } });
        },
      },
      ...[false, true].map((after) => ({
        label: `Insert ${label} ${(isColumn ? ['Before', 'After'] : ['Above', 'Below'])[Number(after)]}`,
        run: () => {
          const position = idx + (after ? 1 : 0);
          if (isColumn) {
            openColumnDialog(position);
          } else {
            model.insertRow(position);
            refreshFn({ focusTarget: { kind, idx: position } });
          }
        },
      })),
    ];
    actions.forEach((action) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'mep-grid-menu-item';
      button.setAttribute('role', 'menuitem');
      button.textContent = action.label;
      button.disabled = Boolean(action.disabled);
      button.addEventListener('click', () => {
        menu.hidePopover();
        anchor.focus({ preventScroll: true });
        try {
          action.run();
        } catch (error) {
          showToast('error', `${label} action failed`, { detail: error.message });
        }
      });
      menu.append(button);
    });
    menu.addEventListener('keydown', (event) => {
      const buttons = [...menu.querySelectorAll('button:not(:disabled)')];
      const current = buttons.indexOf(document.activeElement);
      let next;
      if (event.key === 'ArrowDown') next = (current + 1) % buttons.length;
      if (event.key === 'ArrowUp') next = (current - 1 + buttons.length) % buttons.length;
      if (event.key === 'Home') next = 0;
      if (event.key === 'End') next = buttons.length - 1;
      if (next !== undefined) {
        event.preventDefault();
        buttons[next].focus();
      }
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        menu.hidePopover();
        anchor.focus({ preventScroll: true });
      }
    });
    menu.addEventListener('toggle', () => {
      const open = menu.matches(':popover-open');
      anchor.setAttribute('aria-expanded', String(open));
    });
    wrap.append(menu);
    activeMenu = menu;
    menu.showPopover();
    const rect = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${Math.max(4, Math.min(rect.bottom, window.innerHeight - menu.offsetHeight - 4))}px`;
    menu.querySelector('button:not(:disabled)').focus();
  }

  function createActionsButton(kind, idx, refreshFn) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mep-grid-actions';
    button.textContent = '...';
    button.setAttribute('aria-label', kind === 'column'
      ? `Actions for column ${model.experiences.columns[idx].name}`
      : `Actions for row ${idx + 1}`);
    button.title = button.getAttribute('aria-label');
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      openActions(button, kind, idx, refreshFn);
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        openActions(button, kind, idx, refreshFn);
      }
    });
    return button;
  }

  // ---- Info bar (built once, outside render()) ----
  const infoBar = document.createElement('div');
  infoBar.className = 'mep-info-bar';

  // Manifest Type
  const typeField = document.createElement('div');
  typeField.className = 'mep-field';
  const typeLabel = document.createElement('label');
  typeLabel.className = 'mep-field-label';
  typeLabel.textContent = 'Manifest Type';
  const typeSelect = document.createElement('select');
  typeSelect.className = 'mep-select';
  MANIFEST_TYPES.forEach((t) => {
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = t.charAt(0).toUpperCase() + t.slice(1);
    if (t === model.info.type) opt.selected = true;
    typeSelect.append(opt);
  });
  typeSelect.addEventListener('change', (e) => model.setInfo('type', e.target.value));
  typeField.append(typeLabel, typeSelect);

  const consentField = document.createElement('div');
  consentField.className = 'mep-field';
  const consentLabel = document.createElement('label');
  consentLabel.className = 'mep-field-label';
  consentLabel.textContent = 'Consent Type';
  const consentSelect = document.createElement('select');
  consentSelect.className = 'mep-select';
  consentSelect.required = true;
  const consentPlaceholder = document.createElement('option');
  consentPlaceholder.value = '';
  consentPlaceholder.textContent = 'Select consent type';
  consentSelect.append(consentPlaceholder);
  CONSENT_TYPES.forEach((consentType) => {
    const opt = document.createElement('option');
    opt.value = consentType;
    opt.textContent = consentType;
    consentSelect.append(opt);
  });
  consentSelect.value = model.info.consentType;
  consentSelect.addEventListener('change', (e) => model.setInfo('consentType', e.target.value));
  consentField.append(consentLabel, consentSelect);

  // The Placeholders tab's own Type selector can also change model.info.type
  // (switching to/from promo) — keep this select's displayed value in sync
  // when that happens, since it's otherwise only set once at build time.
  model.onChange(() => {
    if (typeSelect.value !== model.info.type) typeSelect.value = model.info.type;
  });

  // Execution Order
  const orderField = document.createElement('div');
  orderField.className = 'mep-field';
  const orderLabel = document.createElement('label');
  orderLabel.className = 'mep-field-label';
  orderLabel.textContent = 'Execution Order';
  const orderSelect = document.createElement('select');
  orderSelect.className = 'mep-select';
  EXECUTION_ORDERS.forEach((o) => {
    const opt = document.createElement('option');
    opt.value = o;
    opt.textContent = o;
    if (o === model.info.executionOrder) opt.selected = true;
    orderSelect.append(opt);
  });
  orderSelect.addEventListener('change', (e) => model.setInfo('executionOrder', e.target.value));
  orderField.append(orderLabel, orderSelect);

  // Override Name
  const nameField = document.createElement('div');
  nameField.className = 'mep-field';
  const nameLabel = document.createElement('label');
  nameLabel.className = 'mep-field-label';
  nameLabel.textContent = 'Override Name';
  const nameInput = document.createElement('input');
  nameInput.className = 'mep-input';
  nameInput.type = 'text';
  nameInput.placeholder = 'optional';
  nameInput.value = model.info.overrideName || '';
  nameInput.addEventListener('change', (e) => model.setInfo('overrideName', e.target.value));
  nameField.append(nameLabel, nameInput);

  infoBar.append(typeField, consentField, orderField, nameField);
  wrap.append(infoBar);

  // ---- Grid (rebuilt on each render()) ----
  // opts.revealLastRow: after rendering, scroll the newly added (last) row into
  // view and focus its first field instead of preserving the prior scroll
  // position. Used by "+ Add Row"; every other caller preserves position.
  function render(opts = {}) {
    if (activeMenu) {
      activeMenu.remove();
      activeMenu = null;
    }
    // Preserve scroll position before re-rendering
    let savedScrollLeft = 0;
    let savedScrollTop = 0;
    const existingGridWrapper = wrap.querySelector('.mep-grid-wrapper');
    if (existingGridWrapper) {
      const source = pendingScroll?.grid === existingGridWrapper
        ? pendingScroll : existingGridWrapper;
      savedScrollLeft = source.scrollLeft;
      savedScrollTop = source.scrollTop;
    }

    // Remove everything after the info bar
    while (wrap.lastChild !== infoBar) wrap.removeChild(wrap.lastChild);

    const gridWrapper = document.createElement('div');
    gridWrapper.className = 'mep-grid-wrapper';

    const table = document.createElement('table');
    table.className = 'mep-grid';

    // Declared early (before thead/tbody are populated below) so the
    // column-header drag handlers can reference it without triggering
    // no-use-before-define — it's only populated once the "Body" section runs.
    const tbody = document.createElement('tbody');

    // Header
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');

    headerRow.append(createResizableTh('#', 'col-handle'));
    headerRow.append(createResizableTh('Action', 'col-action', {
      savedWidth: model.experiences.columnWidths.action,
      onResize: (w) => model.setColumnWidth('action', w),
    }));
    headerRow.append(createResizableTh('Selector', 'col-selector', {
      savedWidth: model.experiences.columnWidths.selector,
      onResize: (w) => model.setColumnWidth('selector', w),
    }));
    headerRow.append(createResizableTh('Page Filter', 'col-page-filter', {
      savedWidth: model.experiences.columnWidths.pageFilter,
      onResize: (w) => model.setColumnWidth('pageFilter', w),
    }));

    // Fixed columns above occupy header/row positions 0-3; experience
    // columns start at position 4 — used to find each column's cells
    // (header th + every row's td) for drag indicator styling.
    const FIXED_COL_COUNT = 4;

    function getColumnCells(colIdx) {
      const cellIdx = FIXED_COL_COUNT + colIdx;
      const cells = [headerRow.children[cellIdx]];
      tbody.querySelectorAll('tr').forEach((row) => {
        cells.push(row.children[cellIdx]);
      });
      return cells;
    }

    function clearColumnDragIndicators() {
      table.querySelectorAll('.col-insert-before, .col-insert-after').forEach((cell) => {
        cell.classList.remove('col-insert-before', 'col-insert-after');
      });
    }

    model.experiences.columns.forEach((col, colIdx) => {
      const isTarget = col.name.toLowerCase().startsWith('target');
      const th = createResizableTh('', `col-experience${isTarget ? ' target' : ''}`, {
        savedWidth: model.experiences.columnWidths[col.name],
        onResize: (w) => model.setColumnWidth(col.name, w),
      });

      const colNameLabel = document.createElement('span');
      colNameLabel.className = 'col-name-label';
      colNameLabel.textContent = col.name;
      colNameLabel.title = 'Double-click to rename';
      colNameLabel.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        showRenameColumnDialog({
          currentName: col.name,
          isDuplicate: (name) => isDuplicateColumnName(model, name, colIdx),
          onRename: (name) => {
            const ok = model.renameColumn(colIdx, name);
            if (ok) render();
            return ok;
          },
        });
      });
      th.prepend(colNameLabel);
      const actionsButton = createActionsButton('column', colIdx, render);
      th.append(actionsButton);
      th.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openActions(actionsButton, 'column', colIdx, render);
      });

      const grip = document.createElement('span');
      grip.className = 'col-drag-handle';
      grip.textContent = '⠿';
      grip.title = 'Drag to reorder column';
      grip.setAttribute('aria-hidden', 'true');
      th.prepend(grip);

      attachColumnDragReorder(th, grip, colIdx, {
        getColumnCells,
        clearIndicators: clearColumnDragIndicators,
        onDrop: (fromIdx, toIdx) => {
          model.moveColumn(fromIdx, toIdx);
          render();
        },
      });

      if (model.experiences.columns.length > 1) {
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'col-delete-header-btn';
        deleteBtn.textContent = '×';
        deleteBtn.title = 'Delete column';
        deleteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          showDeleteColumnDialog({
            colName: col.name,
            onDelete: () => {
              model.removeColumn(colIdx);
              render();
            },
          });
        });
        th.append(deleteBtn);
      }

      headerRow.append(th);
    });

    const addColTh = document.createElement('th');
    addColTh.className = 'col-add';
    addColTh.textContent = '+';
    addColTh.title = 'Add Experience Column';
    openColumnDialog = (position = model.experiences.columns.length) => showAddColumnDialog({
      title: 'Add Experience Column',
      placeholder: 'e.g., all, target-returning-users',
      isDuplicate: (name) => isDuplicateColumnName(model, name),
      onAdd: (name) => {
        model.insertColumn(position, name);
        render({ focusTarget: { kind: 'column', idx: position } });
      },
    });
    addColTh.addEventListener('click', () => openColumnDialog());
    headerRow.append(addColTh);

    headerRow.append(createResizableTh('', 'col-handle'));

    thead.append(headerRow);
    table.append(thead);

    // Body

    function clearDragIndicators() {
      tbody.querySelectorAll('tr').forEach((row) => {
        row.classList.remove('drag-insert-before', 'drag-insert-after');
      });
    }

    model.experiences.rows.forEach((row, rowIdx) => {
      const tr = document.createElement('tr');

      // Reapply any persisted row height so a rebuilt table keeps the size.
      const savedHeight = model.experiences.rowHeights[rowIdx];
      if (Number.isFinite(savedHeight)) {
        tr.style.setProperty('--mep-row-height', `${savedHeight}px`);
        tr.classList.add('row-resized');
      }

      // Apply row background: built-in named class, or the generic custom class
      // for config-defined actions.
      if (row.action) {
        if (ROW_CSS_MAP[row.action]) {
          tr.classList.add(ROW_CSS_MAP[row.action]);
        } else if (isExtendedAction(row.action)) {
          tr.classList.add('row-custom');
          const color = getExtendedActionColor(row.action);
          if (color) tr.style.setProperty('--row-accent', color);
        }
      }

      // Row number / drag handle
      const handleTd = document.createElement('td');
      handleTd.className = 'col-handle';

      const handle = document.createElement('div');
      handle.className = 'drag-handle';
      handle.title = 'Drag to reorder';

      const grip = document.createElement('span');
      grip.className = 'drag-handle-grip';
      grip.textContent = '⠿';
      grip.setAttribute('aria-hidden', 'true');

      const rowNum = document.createElement('span');
      rowNum.textContent = rowIdx + 1;

      handle.append(grip, rowNum);
      handleTd.append(handle);
      const actionsButton = createActionsButton('row', rowIdx, render);
      handleTd.append(actionsButton);
      handleTd.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openActions(actionsButton, 'row', rowIdx, render);
      });

      // Row resize handle — drag the bottom edge to set an explicit row height.
      const rowResizeHandle = document.createElement('span');
      rowResizeHandle.className = 'mep-row-resize-handle';
      rowResizeHandle.title = 'Drag to resize row';
      attachRowResize(rowResizeHandle, tr, (newH) => model.setRowHeight(rowIdx, newH));
      handleTd.append(rowResizeHandle);

      attachRowDragReorder(tr, handle, rowIdx, {
        clearIndicators: clearDragIndicators,
        onDrop: (fromIdx, toIdx) => {
          model.moveRow(fromIdx, toIdx);
          render();
        },
      });
      tr.append(handleTd);

      // Action cell
      tr.append(createActionCell(row, rowIdx, model, tr));

      // Selector cell — textarea with URL link button
      tr.append(createTextCell(row.selector, (val) => model.updateRow(rowIdx, 'selector', val)));

      // Page Filter cell — plain input
      tr.append(createInputCell(
        row.pageFilter,
        (val) => model.updateRow(rowIdx, 'pageFilter', val),
        { onInput: true },
      ));

      // Experience column cells — textarea with URL link button
      model.experiences.columns.forEach((col) => {
        tr.append(createTextCell(
          row.values[col.name] || '',
          (val) => model.updateRowValue(rowIdx, col.name, val),
        ));
      });

      // Add column spacer
      const spacerTd = document.createElement('td');
      spacerTd.style.border = 'none';
      spacerTd.style.background = 'transparent';
      tr.append(spacerTd);

      // Delete row button
      const deleteTd = document.createElement('td');
      deleteTd.className = 'col-delete';
      const deleteBtn = document.createElement('button');
      deleteBtn.textContent = '×';
      deleteBtn.title = 'Delete row';
      deleteBtn.addEventListener('click', () => { model.removeRow(rowIdx); render(); });
      deleteTd.append(deleteBtn);
      tr.append(deleteTd);

      tbody.append(tr);
    });

    table.append(tbody);
    gridWrapper.append(table);
    wrap.append(gridWrapper);

    // Add row button
    const footer = document.createElement('div');
    footer.className = 'mep-grid-footer';
    const addRowBtn = document.createElement('button');
    addRowBtn.className = 'mep-btn';
    addRowBtn.textContent = '+ Add Row';
    addRowBtn.addEventListener('click', () => { model.addRow(); render({ revealLastRow: true }); });
    footer.append(addRowBtn);
    wrap.append(footer);
    gridWrapper.tabIndex = -1;
    if (opts.historyFocus) {
      const {
        row, column, selector, start, end, fallback,
      } = opts.historyFocus;
      const targetRow = row >= 0
        ? tbody.children[Math.min(row, tbody.children.length - 1)]
        : headerRow;
      const targetCell = targetRow?.children[Math.min(column, headerRow.children.length - 1)];
      const field = column >= 0 ? targetCell?.querySelector(selector) : null;
      const target = field || (fallback === 'footer' ? addRowBtn : gridWrapper);
      target.focus({ preventScroll: true });
      if (field && start != null && typeof field.setSelectionRange === 'function') {
        field.setSelectionRange(start, end);
      }
    } else {
      gridWrapper.focus({ preventScroll: true });
    }
    pendingScroll = {
      grid: gridWrapper, scrollLeft: savedScrollLeft, scrollTop: savedScrollTop,
    };

    // Restore scroll position in a rAF rather than synchronously. Each cell
    // textarea starts at rows=1 and schedules its own requestAnimationFrame to
    // auto-grow to its content height; that relayout is what sets the grid's
    // final scrollHeight. A synchronous restore here runs before those grows,
    // so scrollTop is clamped against a too-short scrollHeight and the grid
    // jumps toward the top once the rows expand. Deferring to a rAF (which runs
    // after the auto-grow rAFs scheduled earlier this frame) restores against
    // the final height. scrollLeft is unaffected by row growth but is restored
    // here too so both axes stay in one place.
    requestAnimationFrame(() => {
      if (pendingScroll?.grid !== gridWrapper) return;
      // Horizontal position is always preserved so the user doesn't lose their
      // place among the experience columns.
      gridWrapper.scrollLeft = savedScrollLeft;
      if (opts.revealLastRow) {
        // Scroll to the bottom so the new row is visible, then focus its first
        // field for immediate editing. preventScroll keeps the focus call from
        // yanking the horizontal position back to the left.
        gridWrapper.scrollTop = gridWrapper.scrollHeight;
        const lastTr = tbody.querySelector('tr:last-child');
        const field = lastTr && lastTr.querySelector('select, textarea, input');
        if (field) field.focus({ preventScroll: true });
      } else {
        gridWrapper.scrollTop = savedScrollTop;
      }
      if (opts.focusTarget && !activeMenu?.matches(':popover-open')) {
        const { kind, idx } = opts.focusTarget;
        const target = kind === 'column'
          ? headerRow.children[FIXED_COL_COUNT + idx]
          : tbody.children[idx];
        const field = target?.querySelector(kind === 'column' ? '.mep-grid-actions' : 'select, textarea, input');
        if (field) {
          field.focus({ preventScroll: true });
          field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
      }
      pendingScroll = null;
    });
  }

  function applyHistory(redo) {
    const active = document.activeElement;
    const row = active?.closest('tbody tr');
    const cell = active?.closest('td, th');
    const grid = wrap.querySelector('.mep-grid');
    const focus = {
      row: row ? [...row.parentElement.children].indexOf(row) : -1,
      column: cell ? [...cell.parentElement.children].indexOf(cell) : -1,
      selector: active?.matches('textarea, input, select') ? active.tagName.toLowerCase() : '.mep-grid-actions',
      start: active?.selectionStart,
      end: active?.selectionEnd,
    };
    const fallback = active?.closest('.mep-grid-footer') ? 'footer' : 'grid';
    if (grid?.contains(active)) active.blur();
    model.endExperienceEdit();
    const changed = redo ? model.redoExperiences() : model.undoExperiences();
    if (changed) {
      render({ historyFocus: { ...focus, fallback } });
    } else if (active && wrap.contains(active)) {
      active.focus({ preventScroll: true });
    }
  }

  function handleHistoryKeydown(event) {
    if (!wrap.isConnected || wrap.style.display === 'none'
      || event.defaultPrevented || event.isComposing || event.altKey
      || !(event.ctrlKey || event.metaKey)
      || event.target.closest('.mep-dialog-overlay, .mep-info-bar, #tab-placeholders')
      || ((event.target.matches('input, textarea, select') || event.target.isContentEditable)
        && !event.target.closest('.mep-grid-wrapper'))) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && !(key === 'y' && event.ctrlKey && !event.shiftKey)) return;
    event.preventDefault();
    applyHistory(key === 'y' || event.shiftKey);
  }

  wrap.addEventListener('keydown', handleHistoryKeydown);

  wrap.addEventListener('beforeinput', (event) => {
    if (!isGridTextField(event.target) || !event.cancelable
      || !['historyUndo', 'historyRedo'].includes(event.inputType)) return;
    event.preventDefault();
    applyHistory(event.inputType === 'historyRedo');
  });

  render();
  container.append(wrap);
  return { el: wrap, refresh: render, handleHistoryKeydown };
}

/**
 * Apply the visual accent for an action to its cell (<td> left border) and row
 * (<tr> background). Clears any prior built-in or custom accent first so
 * switching actions never leaves stale styling behind.
 * - Built-in actions use their named CSS classes (unchanged behavior).
 * - Extended (config) actions use the generic action-custom / row-custom
 *   classes, with an inline --row-accent color when the config supplied one.
 */
function applyActionAccent(td, tr, value) {
  // Clear built-in classes
  Object.values(ACTION_CSS_MAP).forEach((cls) => td.classList.remove(cls));
  Object.values(ROW_CSS_MAP).forEach((cls) => tr.classList.remove(cls));
  // Clear custom accent
  td.classList.remove('action-custom');
  tr.classList.remove('row-custom');
  tr.style.removeProperty('--row-accent');

  if (!value) return;

  if (ACTION_CSS_MAP[value]) {
    td.classList.add(ACTION_CSS_MAP[value]);
    if (ROW_CSS_MAP[value]) tr.classList.add(ROW_CSS_MAP[value]);
    return;
  }

  if (isExtendedAction(value)) {
    td.classList.add('action-custom');
    tr.classList.add('row-custom');
    const color = getExtendedActionColor(value);
    if (color) tr.style.setProperty('--row-accent', color);
  }
}

/**
 * Action dropdown cell — applies left-border accent to the <td>
 * and row background class to the parent <tr>.
 */
function createActionCell(row, rowIdx, model, tr) {
  const td = document.createElement('td');
  td.className = 'action-cell';

  const select = document.createElement('select');
  select.className = 'action-select';

  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent = '— Select Action —';
  select.append(emptyOpt);

  // Options from the merged registry: built-ins first, then config extras.
  let currentIsKnown = !row.action;
  getActions().forEach(({ value, label }) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    if (value === row.action) {
      opt.selected = true;
      currentIsKnown = true;
    }
    select.append(opt);
  });

  // Preserve an action value that isn't in the current registry (e.g. a
  // manifest referencing an action whose config row was removed) so opening
  // and saving the file never silently drops it.
  if (!currentIsKnown) {
    const opt = document.createElement('option');
    opt.value = row.action;
    opt.textContent = row.action;
    opt.selected = true;
    select.append(opt);
  }

  // Initial <td> accent (row background is set by the row renderer).
  if (row.action && ACTION_CSS_MAP[row.action]) {
    td.classList.add(ACTION_CSS_MAP[row.action]);
  } else if (row.action && isExtendedAction(row.action)) {
    td.classList.add('action-custom');
    const color = getExtendedActionColor(row.action);
    if (color) tr.style.setProperty('--row-accent', color);
  }

  select.addEventListener('change', (e) => {
    model.updateRow(rowIdx, 'action', e.target.value);
    applyActionAccent(td, tr, e.target.value);
  });

  td.append(select);
  return td;
}
