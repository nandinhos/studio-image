import {
  StudioError,
  type CommandConflict,
  type StudioCommandDefinition,
  type StudioCommandId,
  type StudioGroupId,
} from '@nando/contracts';
import { getCommandById, getStudioGroupById, isStudioCommandId } from './catalog.js';

export const EXCLUSIVE_STUDIO_GROUPS: readonly StudioGroupId[] = ['creative', 'camera', 'lighting'];

export interface CommandSelectionValidation {
  readonly valid: boolean;
  readonly conflicts: readonly CommandConflict[];
}

export interface ToggleCommandResult {
  readonly commands: readonly StudioCommandId[];
  readonly replacedCommandId: StudioCommandId | null;
  readonly conflictNotice: string | null;
}

function resolveCommandStrict(id: StudioCommandId): StudioCommandDefinition {
  if (!isStudioCommandId(id)) {
    throw new StudioError('VALIDATION_ERROR', `Unknown studio command: ${String(id)}`, { commandId: id });
  }
  const def = getCommandById(id);
  if (!def) {
    throw new StudioError('VALIDATION_ERROR', `Unknown studio command: ${String(id)}`, { commandId: id });
  }
  return def;
}

/**
 * Valida a regra anti-conflito: múltiplos de Edição/Composição são permitidos,
 * mas no máximo 1 Estilo Criativo, 1 Ângulo de Câmera e 1 Iluminação por vez.
 */
export function validateCommandSelection(commandIds: readonly StudioCommandId[]): CommandSelectionValidation {
  const uniqueIds = Array.from(new Set(commandIds));
  const grouped = new Map<StudioGroupId, StudioCommandId[]>();

  for (const id of uniqueIds) {
    const def = resolveCommandStrict(id);
    const list = grouped.get(def.studio) ?? [];
    list.push(def.id);
    grouped.set(def.studio, list);
  }

  const conflicts: CommandConflict[] = [];
  for (const groupId of EXCLUSIVE_STUDIO_GROUPS) {
    const activeInGroup = grouped.get(groupId) ?? [];
    if (activeInGroup.length > 1) {
      const groupDef = getStudioGroupById(groupId);
      const label = groupDef?.label ?? groupId;
      conflicts.push({
        group: groupId,
        conflictingCommands: activeInGroup,
        message: `${label} permite apenas 1 comando por vez (recebido: ${activeInGroup.join(', ')}).`,
      });
    }
  }

  return {
    valid: conflicts.length === 0,
    conflicts,
  };
}

/**
 * Alterna um comando na seleção aplicando substituição automática em grupos exclusivos.
 */
export function toggleStudioCommand(
  currentIds: readonly StudioCommandId[],
  targetId: StudioCommandId,
): ToggleCommandResult {
  const targetDef = resolveCommandStrict(targetId);
  const uniqueCurrent = Array.from(new Set(currentIds));

  if (uniqueCurrent.includes(targetId)) {
    return {
      commands: uniqueCurrent.filter((id) => id !== targetId),
      replacedCommandId: null,
      conflictNotice: null,
    };
  }

  const groupDef = getStudioGroupById(targetDef.studio);
  const isExclusive = groupDef?.exclusive ?? false;

  if (!isExclusive) {
    return {
      commands: [...uniqueCurrent, targetId],
      replacedCommandId: null,
      conflictNotice: null,
    };
  }

  let replacedCommandId: StudioCommandId | null = null;
  const filtered: StudioCommandId[] = [];
  for (const existingId of uniqueCurrent) {
    const existingDef = resolveCommandStrict(existingId);
    if (existingDef.studio === targetDef.studio) {
      replacedCommandId = existingId;
    } else {
      filtered.push(existingId);
    }
  }

  filtered.push(targetId);

  return {
    commands: filtered,
    replacedCommandId,
    conflictNotice:
      replacedCommandId !== null
        ? `${groupDef?.label ?? targetDef.studio}: ${targetId} substituiu ${replacedCommandId} (máx. 1 por categoria).`
        : null,
  };
}
