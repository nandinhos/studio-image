import {
  StudioError,
  validatePromptText,
  type ComposedPromptResult,
  type DepthOfFieldOption,
  type FocalLengthOption,
  type IntensityBand,
  type PromptCompositionInput,
  type QualityFinishOption,
  type StudioCommandDefinition,
} from '@nando/contracts';
import { getCommandById } from './catalog.js';
import { validateCommandSelection } from './conflict-rules.js';

export function getIntensityBand(intensity: number): IntensityBand {
  if (intensity <= 33) return 'subtle';
  if (intensity <= 66) return 'balanced';
  return 'intense';
}

function intensityBandLabelPt(band: IntensityBand): string {
  if (band === 'subtle') return 'Sutil';
  if (band === 'balanced') return 'Equilibrada';
  return 'Intensa';
}

function describeFocalLength(option: FocalLengthOption): string {
  if (option === 'auto') return 'Automatic focal length preserving natural perspective';
  return `${option} equivalent optical lens perspective`;
}

function describeDepthOfField(option: DepthOfFieldOption): string {
  if (option === 'auto') return 'Automatic balanced depth of field';
  if (option === 'shallow_f1_4') return 'Shallow depth of field (f/1.4 creamy background bokeh)';
  if (option === 'medium_f4') return 'Medium studio depth of field (f/4 crisp subject separation)';
  return 'Deep architectural depth of field (f/11 front-to-back sharpness)';
}

function describeQuality(option: QualityFinishOption): string {
  if (option === 'high_definition') return 'High definition photographic finish';
  if (option === 'ultra_detailed') return 'Ultra-detailed micro-texture finish';
  if (option === 'editorial_premium') return 'Premium editorial magazine print finish';
  return 'High-end commercial advertising campaign finish';
}

/**
 * Compõe o prompt técnico estruturado a partir dos comandos ativos, parâmetros fotográficos
 * e protocolo de preservação, aplicando regra anti-conflito e validação estrita.
 */
export function composeTechnicalPrompt(input: PromptCompositionInput): ComposedPromptResult {
  const { intensity } = input.photographic;
  if (!Number.isFinite(intensity) || intensity < 0 || intensity > 100) {
    throw new StudioError('VALIDATION_ERROR', 'Transformation intensity must be between 0 and 100.', {
      intensity,
    });
  }

  const artistic = (input.artisticDirection ?? '').trim();
  if (input.commands.length === 0 && artistic.length < 3) {
    throw new StudioError(
      'VALIDATION_ERROR',
      'Select at least one studio command or provide an artistic direction (>= 3 characters).',
    );
  }

  const validation = validateCommandSelection(input.commands);
  if (!validation.valid) {
    throw new StudioError(
      'VALIDATION_ERROR',
      validation.conflicts.map((c) => c.message).join(' '),
      { conflicts: validation.conflicts },
    );
  }

  const uniqueIds = Array.from(new Set(input.commands));
  const appliedCommands: StudioCommandDefinition[] = [];
  for (const id of uniqueIds) {
    const def = getCommandById(id);
    if (def) {
      appliedCommands.push(def);
    }
  }

  const band = getIntensityBand(intensity);
  const subjectText =
    input.photographic.mainSubject.trim() === '' || input.photographic.mainSubject.trim() === 'auto'
      ? 'Detect primary subject automatically'
      : input.photographic.mainSubject.trim();

  const lines: string[] = [];

  lines.push(
    input.mode === 'edit'
      ? '[MODE] Non-destructive photographic editing of the attached source image.'
      : '[MODE] High-precision photographic image generation.',
  );

  lines.push(
    `[SUBJECT & INTENSITY] Primary subject: ${subjectText}. Transformation strength: ${Math.round(intensity)}% (${band}).`,
  );

  if (appliedCommands.length > 0) {
    lines.push('[ACTIVE STUDIO DIRECTIVES]');
    for (const cmd of appliedCommands) {
      const override = input.commandOverrides?.[cmd.id] ?? cmd.defaultParams;
      const overrideSuffix =
        override && Object.keys(override).length > 0
          ? ` Params: ${Object.entries(override)
              .map(([k, v]) => `${k}=${String(v)}`)
              .join(', ')}.`
          : '';
      lines.push(`- ${cmd.id} (${cmd.label}): ${cmd.technicalDirective}${overrideSuffix}`);
    }
  }

  const aspectText =
    input.photographic.aspectRatio === 'original'
      ? 'Keep original aspect ratio'
      : `Target aspect ratio ${input.photographic.aspectRatio}`;

  lines.push(
    `[CAMERA & OPTICS] ${aspectText}; ${describeFocalLength(input.photographic.focalLength)}; ${describeDepthOfField(input.photographic.depthOfField)}; ${describeQuality(input.photographic.quality)}.`,
  );

  const preservationRules: string[] = [];
  if (input.preservation.preserveIdentityAndPhysiognomy) {
    preservationRules.push('Strictly preserve facial identity, physiognomy, and recognizable traits.');
  }
  if (input.preservation.preserveClothingAndAccessories) {
    preservationRules.push('Preserve original clothing, textures, and accessories unless explicitly modified.');
  }
  if (input.preservation.preserveSceneAndUnaffectedObjects) {
    preservationRules.push('Preserve background scene geometry and all unaffected surrounding objects.');
  }
  if (input.preservation.preserveOriginalColorsWhenCompatible) {
    preservationRules.push('Maintain original color palette harmony whenever compatible with requested style.');
  }
  if (input.preservation.requestTransparentBackground) {
    preservationRules.push('Output subject isolated on a clean transparent background.');
  }

  if (preservationRules.length > 0) {
    lines.push('[PRESERVATION PROTOCOL - PRIORITY]');
    for (const rule of preservationRules) {
      lines.push(`- ${rule}`);
    }
  }

  if (artistic.length > 0) {
    lines.push(`[ARTISTIC DIRECTION] ${artistic}`);
  }

  const technicalPrompt = validatePromptText(lines.join('\n'));

  const summaryBullets: string[] = [
    `Modo: ${input.mode === 'edit' ? 'Edição de imagem' : 'Geração nova'}`,
    `Intensidade: ${Math.round(intensity)}% (${intensityBandLabelPt(band)})`,
    `Comandos ativos (${appliedCommands.length}): ${
      appliedCommands.length > 0 ? appliedCommands.map((c) => c.id).join(', ') : 'Nenhum'
    }`,
    `Proporção: ${input.photographic.aspectRatio === 'original' ? 'Original' : input.photographic.aspectRatio}`,
    `Preservação: ${
      [
        input.preservation.preserveIdentityAndPhysiognomy ? 'Rosto/Identidade' : null,
        input.preservation.preserveClothingAndAccessories ? 'Roupas' : null,
        input.preservation.preserveSceneAndUnaffectedObjects ? 'Cenário' : null,
        input.preservation.preserveOriginalColorsWhenCompatible ? 'Cores' : null,
        input.preservation.requestTransparentBackground ? 'Fundo transparente' : null,
      ]
        .filter((x): x is string => x !== null)
        .join(', ') || 'Livre'
    }`,
  ];

  return {
    technicalPrompt,
    summaryBullets,
    intensityBand: band,
    appliedCommands,
    transparentBackground: input.preservation.requestTransparentBackground,
    recommendedAspectRatio: input.photographic.aspectRatio,
  };
}
