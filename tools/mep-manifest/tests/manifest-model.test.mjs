import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ManifestModel } from '../src/data/manifest-model.js';
import { toMepJson } from '../src/data/json-converter.js';

test('copying rows and columns takes independent snapshots without marking dirty', () => {
  const model = ManifestModel.createNew();
  model.updateRow(0, 'action', 'replace');
  model.updateRow(0, 'selector', '.hero');
  model.updateRow(0, 'pageFilter', '/products');
  model.updateRowValue(0, 'all', '/original');
  model.markClean();
  const row = model.copyRow(0);
  const column = model.copyColumn(0);
  assert.equal(model.dirty, false);
  model.updateRowValue(0, 'all', '/edited');
  model.insertRow(1);
  model.pasteRow(1, row);
  assert.deepEqual(model.experiences.rows[1], {
    action: 'replace', selector: '.hero', pageFilter: '/products', values: { all: '/original' },
  });
  model.updateRowValue(1, 'all', '/changed-again');
  assert.equal(row.values.all, '/original');
  assert.deepEqual(column, ['/original']);
});

test('insertion supports both boundaries and keeps layout aligned', () => {
  const model = ManifestModel.createNew();
  model.setRowHeight(0, 90);
  model.setColumnWidth('all', 240);
  model.insertRow(0);
  model.insertRow(model.experiences.rows.length);
  model.insertColumn(0, 'before');
  model.insertColumn(model.experiences.columns.length, 'after');
  assert.deepEqual(model.experiences.rowHeights, [null, 90, null]);
  assert.deepEqual(model.experiences.columns.map((col) => col.name), ['before', 'all', 'after']);
  model.experiences.rows.forEach((row) => {
    assert.deepEqual(row.values, { all: '', before: '', after: '' });
  });
  assert.equal(model.experiences.columnWidths.all, 240);
  assert.equal(model.experiences.columns[1].isDefault, true);
  assert.equal(model.dirty, true);
});

test('column paste retains destination identity and sizing, clearing unmatched rows', () => {
  const model = ManifestModel.createNew();
  model.updateRowValue(0, 'all', '/copied');
  const snapshot = model.copyColumn(0);
  model.insertColumn(1, 'target-new');
  model.setColumnWidth('target-new', 180);
  model.addRow();
  model.updateRowValue(1, 'target-new', '/old');
  model.pasteColumn(1, snapshot);
  assert.deepEqual(model.experiences.rows.map((row) => row.values['target-new']), ['/copied', '']);
  assert.deepEqual(model.experiences.columns[1], { name: 'target-new', isDefault: false });
  assert.equal(model.experiences.columnWidths['target-new'], 180);
  model.pasteColumn(0, snapshot);
  assert.equal(model.experiences.columns[0].isDefault, true);
});

test('row paste maps only current columns and preserves destination height', () => {
  const model = ManifestModel.createNew();
  model.insertColumn(1, 'removed');
  model.updateRowValue(0, 'all', '/copied');
  const snapshot = model.copyRow(0);
  model.removeColumn(1);
  model.insertColumn(1, 'new');
  model.setRowHeight(0, 72);
  model.pasteRow(0, snapshot);
  assert.deepEqual(model.experiences.rows[0].values, { all: '/copied', new: '' });
  assert.deepEqual(model.experiences.rowHeights, [72]);
});

test('deleting the default column promotes the first remaining column', () => {
  const model = ManifestModel.createNew();
  model.insertColumn(1, 'target');
  model.updateRowValue(0, 'all', '/default');
  model.updateRowValue(0, 'target', '/target');
  model.setColumnWidth('all', 240);
  model.setColumnWidth('target', 180);

  model.removeColumn(0);

  assert.deepEqual(model.experiences.columns, [{ name: 'target', isDefault: true }]);
  assert.deepEqual(model.experiences.rows[0].values, { target: '/target' });
  assert.deepEqual(model.experiences.columnWidths, { target: 180 });
  assert.equal(model.toSheet().info.data.find((row) => row.key === 'manifest-default-column').value, 'target');
});

test('the last experience column cannot be deleted', () => {
  const model = ManifestModel.createNew();

  model.removeColumn(0);

  assert.deepEqual(model.experiences.columns, [{ name: 'all', isDefault: true }]);
  assert.equal(model.dirty, false);
  assert.equal(model.undoExperiences(), false);
});

test('invalid insertion or paste is rejected without mutations', () => {
  const model = ManifestModel.createNew();
  const before = model.toSheet();
  ['', ' ALL ', 'action', 'selector', 'page filter (optional)', '__proto__'].forEach((name) => {
    assert.throws(() => model.insertColumn(0, name));
  });
  [-1, 2, 0.5].forEach((idx) => {
    assert.throws(() => model.insertColumn(idx, 'new'));
    assert.throws(() => model.insertRow(idx));
  });
  assert.throws(() => model.pasteColumn(0, null));
  assert.throws(() => model.pasteRow(0, null));
  assert.throws(() => model.copyRow(5));
  assert.throws(() => model.copyColumn(5));
  assert.deepEqual(model.toSheet(), before);
  assert.equal(model.dirty, false);
});

test('inserted and pasted content round-trips in order through DA serialization', () => {
  const model = ManifestModel.createNew();
  model.updateRow(0, 'action', 'replace');
  model.updateRowValue(0, 'all', '/hero');
  const row = model.copyRow(0);
  const column = model.copyColumn(0);
  model.insertColumn(0, 'target-copy');
  model.pasteColumn(0, column);
  model.insertRow(1);
  model.pasteRow(1, row);
  model.setRowHeight(1, 80);
  model.setColumnWidth('target-copy', 200);
  const loaded = new ManifestModel();
  loaded.fromSheet(model.toSheet());
  assert.deepEqual(loaded.experiences, model.experiences);
  assert.equal(loaded.dirty, false);
});

test('experience column casing is preserved through edits, save, reopen, and MEP JSON conversion', () => {
  const model = ManifestModel.createNew();
  assert.equal(model.renameColumn(0, 'TaRgEt-MiXeD'), true);
  model.insertColumn(1, 'lowerCase');
  model.updateRowValue(0, 'TaRgEt-MiXeD', '/mixed');
  model.updateRowValue(0, 'lowerCase', '/lower');

  const sheet = model.toSheet();
  assert.deepEqual(sheet.experiences.columns, [
    'action', 'selector', 'page filter (optional)', 'TaRgEt-MiXeD', 'lowerCase',
  ]);
  assert.equal(Object.hasOwn(sheet.experiences.data[0], 'TaRgEt-MiXeD'), true);
  assert.equal(Object.hasOwn(sheet.experiences.data[0], 'lowerCase'), true);

  const reopened = new ManifestModel();
  reopened.fromSheet(sheet);
  assert.deepEqual(reopened.experiences.columns.map((col) => col.name), [
    'TaRgEt-MiXeD', 'lowerCase',
  ]);
  assert.equal(reopened.experiences.rows[0].values['TaRgEt-MiXeD'], '/mixed');
  assert.equal(reopened.experiences.rows[0].values.lowerCase, '/lower');

  const published = toMepJson(reopened);
  assert.equal(Object.hasOwn(published.experiences[0], 'TaRgEt-MiXeD'), true);
  assert.equal(Object.hasOwn(published.experiences[0], 'lowerCase'), true);
  assert.equal(published.experiences[0]['TaRgEt-MiXeD'], '/mixed');
  assert.equal(published.experiences[0].lowerCase, '/lower');
});

test('text and structural edits share an ordered undo/redo chain', () => {
  const model = ManifestModel.createNew();
  const states = [structuredClone(model.experiences)];
  const operations = [
    () => {
      model.beginExperienceEdit();
      model.updateRow(0, 'selector', '.h');
      model.updateRow(0, 'selector', '.hero');
      model.endExperienceEdit();
    },
    () => model.addRow(),
    () => model.addColumn('target-test'),
    () => model.updateRowValue(0, 'target-test', '/replacement'),
    () => model.removeRow(0),
    () => model.removeColumn(1),
  ];
  operations.forEach((operation) => {
    operation();
    states.push(structuredClone(model.experiences));
  });
  for (let idx = states.length - 2; idx >= 0; idx -= 1) {
    assert.equal(model.undoExperiences(), true);
    assert.deepEqual(model.experiences, states[idx]);
  }
  assert.equal(model.dirty, false);
  assert.equal(model.undoExperiences(), false);
  states.slice(1).forEach((state) => {
    assert.equal(model.redoExperiences(), true);
    assert.deepEqual(model.experiences, state);
  });
  assert.equal(model.redoExperiences(), false);
});

test('grid operations restore independent snapshots including contents, identity, and layout', () => {
  const model = ManifestModel.createNew();
  model.addColumn('target-original');
  model.updateRow(0, 'action', 'replace');
  model.updateRow(0, 'selector', '.hero');
  model.updateRow(0, 'pageFilter', '/products');
  model.updateRowValue(0, 'target-original', '/content');
  model.setColumnWidth('target-original', 240);
  model.setRowHeight(0, 90);
  model.addRow();
  model.updateRowValue(1, 'all', '/second');
  const row = model.copyRow(0);
  const column = model.copyColumn(1);
  const operations = [
    () => model.renameColumn(1, 'target-renamed'),
    () => model.moveColumn(1, 0),
    () => model.moveRow(0, 1),
    () => model.pasteRow(0, row),
    () => model.pasteColumn(1, column),
    () => model.insertRow(1),
    () => model.insertColumn(1, 'target-inserted'),
    () => model.setColumnWidth('target-renamed', 320),
    () => model.setRowHeight(1, 120),
    () => model.removeRow(1),
    () => model.removeColumn(0),
  ];
  operations.forEach((operation) => {
    const before = structuredClone(model.experiences);
    operation();
    const after = structuredClone(model.experiences);
    assert.notDeepEqual(after, before);
    assert.equal(model.undoExperiences(), true);
    assert.deepEqual(model.experiences, before);
    assert.equal(model.redoExperiences(), true);
    assert.deepEqual(model.experiences, after);
  });
});

test('typing groups end at operation boundaries and net-zero edits create no undo step', () => {
  const model = ManifestModel.createNew();
  model.beginExperienceEdit();
  model.updateRowValue(0, 'all', 'a');
  model.updateRowValue(0, 'all', 'ab');
  model.addRow();
  assert.equal(model.undoExperiences(), true);
  assert.equal(model.experiences.rows[0].values.all, 'ab');
  assert.equal(model.undoExperiences(), true);
  assert.equal(model.experiences.rows[0].values.all, '');
  assert.equal(model.undoExperiences(), false);
  model.beginExperienceEdit();
  model.updateRow(0, 'selector', '.temporary');
  model.updateRow(0, 'selector', '');
  model.endExperienceEdit();
  assert.equal(model.undoExperiences(), false);
  assert.equal(model.dirty, false);
});

test('no-op, rejected, and copy operations preserve redo; a new grid edit invalidates it', () => {
  const model = ManifestModel.createNew();
  model.addRow();
  model.undoExperiences();
  model.copyRow(0);
  model.copyColumn(0);
  model.removeColumn(0);
  model.renameColumn(0, 'all');
  model.moveColumn(0, 0);
  model.moveRow(0, 0);
  model.updateRow(0, 'selector', '');
  assert.throws(() => model.insertColumn(0, 'all'));
  assert.throws(() => model.insertRow(-1));
  assert.equal(model.redoExperiences(), true);
  model.undoExperiences();
  model.updateRow(0, 'action', 'replace');
  assert.equal(model.redoExperiences(), false);
});

test('saving retains history and undo tracks the saved state without reverting other tabs', () => {
  const model = ManifestModel.createNew();
  model.updateRowValue(0, 'all', '/saved');
  model.markClean();
  model.addRow();
  model.undoExperiences();
  assert.equal(model.dirty, false);
  model.undoExperiences();
  assert.equal(model.dirty, true);
  model.redoExperiences();
  assert.equal(model.dirty, false);
  model.setInfo('overrideName', 'keep settings');
  model.addPlaceholder('key', 'keep placeholder');
  model.addPromoRow();
  model.updatePromoRowValue(0, 'Value', 'keep promo');
  model.undoExperiences();
  assert.equal(model.experiences.rows[0].values.all, '');
  assert.equal(model.info.overrideName, 'keep settings');
  assert.deepEqual(model.placeholders, [{ key: 'key', value: 'keep placeholder' }]);
  assert.equal(model.promo.rows[0].values.Value, 'keep promo');
  model.redoExperiences();
  assert.equal(model.experiences.rows[0].values.all, '/saved');
  assert.equal(model.dirty, true);
});

test('edits made during a save remain dirty and undo can reach the saved snapshot', () => {
  const model = ManifestModel.createNew();
  model.beginExperienceEdit();
  model.updateRow(0, 'selector', '.saved');
  model.endExperienceEdit();
  const savingState = model.getContentState();
  model.beginExperienceEdit();
  model.updateRow(0, 'selector', '.saved-later');
  model.markClean(savingState);
  assert.equal(model.dirty, true);
  model.undoExperiences();
  assert.equal(model.experiences.rows[0].selector, '.saved');
  assert.equal(model.dirty, false);
  model.redoExperiences();
  assert.equal(model.dirty, true);
});

test('new and loaded manifests start without history and serialization excludes history', () => {
  const model = ManifestModel.createNew();
  assert.equal(model.undoExperiences(), false);
  assert.equal(model.redoExperiences(), false);
  const sheet = model.toSheet();
  model.addRow();
  model.undoExperiences();
  assert.deepEqual(model.toSheet(), sheet);
  model.fromSheet(sheet);
  assert.equal(model.undoExperiences(), false);
  assert.equal(model.redoExperiences(), false);
  assert.equal(model.dirty, false);
  const loadedSheet = model.toSheet();
  model.updateRowValue(0, 'all', '/loaded-edit');
  assert.equal(model.undoExperiences(), true);
  assert.deepEqual(model.toSheet(), loadedSheet);
});

test('undo and redo notify listeners with the restored grid and dirty status', () => {
  const model = ManifestModel.createNew();
  const changes = [];
  model.onChange((updated) => changes.push({
    rows: updated.experiences.rows.length, dirty: updated.dirty,
  }));
  model.addRow();
  model.undoExperiences();
  model.redoExperiences();
  model.redoExperiences();
  assert.deepEqual(changes, [
    { rows: 2, dirty: true },
    { rows: 1, dirty: false },
    { rows: 2, dirty: true },
  ]);
});
