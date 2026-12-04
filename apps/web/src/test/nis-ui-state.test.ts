import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { StudioCommandDefinition } from '@nando/contracts';
import {
  canRedoSelection,
  canUndoSelection,
  createSelectionHistory,
  getIntensityLabelPt,
  pushSelectionHistory,
  redoSelection,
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
});
