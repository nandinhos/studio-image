import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { StudioCommandDefinition } from '@nando/contracts';
import {
  canRedoSelection,
  canUndoSelection,
  createSelectionHistory,
  formatAssetOriginLabelPt,
  getIntensityLabelPt,
  pushSelectionHistory,
  redoSelection,
  removeAssetFromSelectionHistory,
  toggleCommandSelection,
  undoSelection,
} from '../index.js';

const MOCK_CATALOG: readonly StudioCommandDefinition[] = [
  {
    id: '/proedit',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Pro Edit',
    shortDescription: 'desc',
    visualAccent: '#3b82f6',
    visualPreviewTag: 'PRO',
    technicalDirective: 'directive',
    preservationHint: 'hint',
  },
  {
    id: '/restore',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Restore',
    shortDescription: 'desc',
    visualAccent: '#10b981',
    visualPreviewTag: 'RESTORE',
    technicalDirective: 'directive',
    preservationHint: 'hint',
  },
  {
    id: '/cartoon3d',
    studio: 'creative',
    sidebarSection: 'styles',
    label: '3D',
    shortDescription: 'desc',
    visualAccent: '#f43f5e',
    visualPreviewTag: '3D',
    technicalDirective: 'directive',
    preservationHint: 'hint',
  },
  {
    id: '/anime',
    studio: 'creative',
    sidebarSection: 'styles',
    label: 'Anime',
    shortDescription: 'desc',
    visualAccent: '#ec4899',
    visualPreviewTag: 'ANIME',
    technicalDirective: 'directive',
    preservationHint: 'hint',
  },
];

describe('@nando/web: NIS state & undo/redo helpers', () => {
  it('computes Portuguese intensity labels', () => {
    assert.equal(getIntensityLabelPt(25), 'Sutil');
    assert.equal(getIntensityLabelPt(50), 'Equilibrada');
    assert.equal(getIntensityLabelPt(85), 'Intensa');
  });

  it('enforces exclusive studio replacement while allowing multiple edits', () => {
    let sel = toggleCommandSelection([], MOCK_CATALOG[0]!, MOCK_CATALOG).commands;
    sel = toggleCommandSelection(sel, MOCK_CATALOG[1]!, MOCK_CATALOG).commands;
    assert.deepEqual(sel, ['/proedit', '/restore']);

    const firstStyle = toggleCommandSelection(sel, MOCK_CATALOG[2]!, MOCK_CATALOG);
    assert.equal(firstStyle.replacedId, null);

    const secondStyle = toggleCommandSelection(firstStyle.commands, MOCK_CATALOG[3]!, MOCK_CATALOG);
    assert.equal(secondStyle.replacedId, '/cartoon3d');
    assert.ok(secondStyle.notice?.includes('/anime'));
    assert.deepEqual(secondStyle.commands, ['/proedit', '/restore', '/anime']);
  });

  it('tracks undo and redo selection history cleanly', () => {
    let history = createSelectionHistory('a1');
    assert.equal(canUndoSelection(history), false);

    history = pushSelectionHistory(history, 'a2');
    history = pushSelectionHistory(history, 'a3');
    assert.equal(canUndoSelection(history), true);
    assert.equal(canRedoSelection(history), false);

    const u1 = undoSelection(history);
    assert.equal(u1.assetId, 'a2');
    assert.equal(canRedoSelection(u1.state), true);

    const r1 = redoSelection(u1.state);
    assert.equal(r1.assetId, 'a3');
  });

  it('removes deleted assets from selection history cleanly and formats origin labels in Portuguese', () => {
    assert.equal(formatAssetOriginLabelPt('imported'), 'Original importado');
    assert.equal(formatAssetOriginLabelPt('ai_generated'), 'Gerado por IA');
    assert.equal(formatAssetOriginLabelPt('ai_edited'), 'Edição IA');
    assert.equal(formatAssetOriginLabelPt('deterministic_edit'), 'Ajuste local');

    // Remove o item selecionado e aplica fallback para a versão anterior
    let history = createSelectionHistory('a1');
    history = pushSelectionHistory(history, 'a2');
    history = pushSelectionHistory(history, 'a3');
    const afterRemoveSelected = removeAssetFromSelectionHistory(history, 'a3', 'a2');
    assert.deepEqual(afterRemoveSelected.entries, ['a1', 'a2']);
    assert.equal(afterRemoveSelected.index, 1);

    // Remove item intermediário não selecionado preservando seleção atual e colapsando duplicata adjacente
    const historyWithDup = { entries: ['a1', 'a2', 'a1', 'a3'], index: 3 };
    const afterRemoveMid = removeAssetFromSelectionHistory(historyWithDup, 'a2', 'a3');
    assert.deepEqual(afterRemoveMid.entries, ['a1', 'a3']);
    assert.equal(afterRemoveMid.index, 1);

    // Remove o único/último item sem fallback
    const single = createSelectionHistory('a1');
    const empty = removeAssetFromSelectionHistory(single, 'a1', '');
    assert.deepEqual(empty, { entries: [], index: -1 });
  });
});
