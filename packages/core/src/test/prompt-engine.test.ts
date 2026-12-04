import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStudioError, type StudioCommandId } from '@nando/contracts';
import {
  BUILTIN_SMART_PRESETS,
  STUDIO_COMMANDS,
  STUDIO_GROUPS,
  applySmartPreset,
  composeTechnicalPrompt,
  createDefaultPromptInput,
  getIntensityBand,
  toggleStudioCommand,
  validateCommandSelection,
} from '../index.js';

describe('@nando/core prompt-engine: catalog & presets', () => {
  it('registers exactly 8 studios and 37 unique commands with valid metadata', () => {
    assert.equal(STUDIO_GROUPS.length, 8);
    assert.equal(STUDIO_COMMANDS.length, 37);

    const ids = new Set(STUDIO_COMMANDS.map((c) => c.id));
    assert.equal(ids.size, 37);

    const groupIds = new Set(STUDIO_GROUPS.map((g) => g.id));
    for (const cmd of STUDIO_COMMANDS) {
      assert.ok(groupIds.has(cmd.studio), `Invalid studio for ${cmd.id}`);
      assert.ok(cmd.label.trim().length > 0);
      assert.ok(cmd.technicalDirective.trim().length > 10);
      assert.ok(cmd.visualPreviewTag.trim().length > 0);
    }
  });

  it('provides all 8 built-in smart presets with conflict-free commands and valid prompt composition', () => {
    assert.equal(BUILTIN_SMART_PRESETS.length, 8);

    const expectedCounts: Record<string, number> = {
      'fotografia-premium': 3,
      'cinema-hollywood': 3,
      'memoria-restaurada': 3,
      'personagem-3d': 2,
      'heroi-cinematografico': 2,
      'publicidade-luxo': 3,
      'futurista-neon': 3,
      'ensaio-editorial': 3,
    };

    for (const preset of BUILTIN_SMART_PRESETS) {
      assert.equal(preset.commands.length, expectedCounts[preset.id]);
      const validation = validateCommandSelection(preset.commands);
      assert.equal(validation.valid, true, `Preset ${preset.id} must have no conflicts`);

      const composed = composeTechnicalPrompt(applySmartPreset(preset, 'edit'));
      assert.ok(composed.technicalPrompt.includes('[ACTIVE STUDIO DIRECTIVES]'));
      assert.equal(composed.appliedCommands.length, preset.commands.length);
    }
  });
});

describe('@nando/core prompt-engine: anti-conflict rules', () => {
  it('allows multiple professional and composition commands simultaneously', () => {
    let selection: readonly StudioCommandId[] = [];
    for (const cmd of ['/proedit', '/restore', '/denoise', '/removeobject', '/background'] as const) {
      const res = toggleStudioCommand(selection, cmd);
      assert.equal(res.replacedCommandId, null);
      selection = res.commands;
    }
    assert.equal(selection.length, 5);
    assert.equal(validateCommandSelection(selection).valid, true);
  });

  it('replaces previous command when selecting a second creative, camera, or lighting command', () => {
    let selection: readonly StudioCommandId[] = ['/cartoon3d', '/wormview', '/cinematic'];

    const swapCreative = toggleStudioCommand(selection, '/anime');
    assert.equal(swapCreative.replacedCommandId, '/cartoon3d');
    assert.ok(swapCreative.conflictNotice?.includes('/anime'));
    selection = swapCreative.commands;

    const swapCamera = toggleStudioCommand(selection, '/macro');
    assert.equal(swapCamera.replacedCommandId, '/wormview');
    selection = swapCamera.commands;

    const swapLighting = toggleStudioCommand(selection, '/goldenhour');
    assert.equal(swapLighting.replacedCommandId, '/cinematic');
    selection = swapLighting.commands;

    assert.deepEqual(new Set(selection), new Set(['/anime', '/macro', '/goldenhour']));

    const removeOne = toggleStudioCommand(selection, '/anime');
    assert.equal(removeOne.commands.includes('/anime'), false);
    assert.equal(removeOne.replacedCommandId, null);
  });

  it('rejects conflicting exclusive commands in validateCommandSelection and composeTechnicalPrompt', () => {
    const validation = validateCommandSelection(['/cartoon3d', '/anime']);
    assert.equal(validation.valid, false);
    assert.equal(validation.conflicts[0]?.group, 'creative');

    const input = createDefaultPromptInput('edit');
    assert.throws(
      () =>
        composeTechnicalPrompt({
          ...input,
          commands: ['/cinematic', '/goldenhour'],
        }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );
  });
});

describe('@nando/core prompt-engine: composeTechnicalPrompt', () => {
  it('computes intensity bands and composes technical prompt with preservation and overrides', () => {
    assert.equal(getIntensityBand(25), 'subtle');
    assert.equal(getIntensityBand(50), 'balanced');
    assert.equal(getIntensityBand(85), 'intense');

    const result = composeTechnicalPrompt({
      mode: 'generate',
      commands: ['/dutchangle', '/luxuryshot'],
      photographic: {
        mainSubject: 'Relógio suíço mecânico',
        intensity: 60,
        aspectRatio: '4:5',
        focalLength: '85mm',
        depthOfField: 'shallow_f1_4',
        quality: 'advertising_high_end',
      },
      preservation: {
        preserveIdentityAndPhysiognomy: true,
        preserveClothingAndAccessories: false,
        preserveSceneAndUnaffectedObjects: false,
        preserveOriginalColorsWhenCompatible: true,
        requestTransparentBackground: true,
      },
      artisticDirection: 'Dark obsidian pedestal with subtle mist',
      commandOverrides: {
        '/dutchangle': { tiltDegrees: 12 },
      },
    });

    assert.equal(result.intensityBand, 'balanced');
    assert.equal(result.transparentBackground, true);
    assert.equal(result.recommendedAspectRatio, '4:5');
    assert.ok(result.technicalPrompt.includes('Relógio suíço mecânico'));
    assert.ok(result.technicalPrompt.includes('tiltDegrees=12'));
    assert.ok(result.technicalPrompt.includes('transparent background'));
    assert.ok(result.technicalPrompt.includes('Dark obsidian pedestal with subtle mist'));
    assert.ok(result.summaryBullets.some((b) => b.includes('60% (Equilibrada)')));
  });

  it('rejects empty selection without artistic direction and out-of-range intensity', () => {
    const empty = createDefaultPromptInput('edit');
    assert.throws(
      () => composeTechnicalPrompt(empty),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );

    assert.throws(
      () =>
        composeTechnicalPrompt({
          ...empty,
          commands: ['/proedit'],
          photographic: { ...empty.photographic, intensity: 150 },
        }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );
  });
});
