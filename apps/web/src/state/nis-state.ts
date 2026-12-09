import type {
  AssetOriginKind,
  PhotographicParams,
  PreservationProtocol,
  StudioCommandDefinition,
  StudioCommandId,
  StudioGroupId,
} from '@nando/contracts';

const EXCLUSIVE_GROUPS: ReadonlySet<StudioGroupId> = new Set(['creative', 'camera', 'lighting']);

export const DEFAULT_CLIENT_PHOTOGRAPHIC: PhotographicParams = {
  mainSubject: 'auto',
  intensity: 25,
  aspectRatio: 'original',
  focalLength: 'auto',
  depthOfField: 'auto',
  quality: 'high_definition',
};

export const DEFAULT_CLIENT_PRESERVATION: PreservationProtocol = {
  preserveIdentityAndPhysiognomy: true,
  preserveClothingAndAccessories: true,
  preserveSceneAndUnaffectedObjects: true,
  preserveOriginalColorsWhenCompatible: false,
  requestTransparentBackground: false,
};

export function getIntensityLabelPt(intensity: number): 'Sutil' | 'Equilibrada' | 'Intensa' {
  if (intensity <= 33) return 'Sutil';
  if (intensity <= 66) return 'Equilibrada';
  return 'Intensa';
}

export function formatAssetOriginLabelPt(originKind: AssetOriginKind): string {
  switch (originKind) {
    case 'imported':
      return 'Original importado';
    case 'ai_generated':
      return 'Gerado por IA';
    case 'ai_edited':
      return 'Edição IA';
    case 'deterministic_edit':
      return 'Ajuste local';
  }
}

export interface ClientToggleResult {
  readonly commands: readonly StudioCommandId[];
  readonly replacedId: StudioCommandId | null;
  readonly notice: string | null;
}

/**
 * Alterna um comando no estado da UI aplicando a regra anti-conflito (máx. 1 em creative, camera, lighting).
 */
export function toggleCommandSelection(
  current: readonly StudioCommandId[],
  target: StudioCommandDefinition,
  catalog: readonly StudioCommandDefinition[],
): ClientToggleResult {
  const unique = Array.from(new Set(current));

  if (unique.includes(target.id)) {
    return {
      commands: unique.filter((id) => id !== target.id),
      replacedId: null,
      notice: null,
    };
  }

  if (!EXCLUSIVE_GROUPS.has(target.studio)) {
    return {
      commands: [...unique, target.id],
      replacedId: null,
      notice: null,
    };
  }

  const byId = new Map<StudioCommandId, StudioCommandDefinition>(catalog.map((c) => [c.id, c]));
  let replacedId: StudioCommandId | null = null;
  const next: StudioCommandId[] = [];

  for (const id of unique) {
    const def = byId.get(id);
    if (def && def.studio === target.studio) {
      replacedId = id;
    } else {
      next.push(id);
    }
  }

  next.push(target.id);

  return {
    commands: next,
    replacedId,
    notice:
      replacedId !== null
        ? `${target.id} substituiu ${replacedId} (máx. 1 comando ativo em ${target.studio}).`
        : null,
  };
}

export interface SelectionHistoryState {
  readonly entries: readonly string[];
  readonly index: number;
}

export function createSelectionHistory(initialId = ''): SelectionHistoryState {
  if (!initialId) {
    return { entries: [], index: -1 };
  }
  return { entries: [initialId], index: 0 };
}

export function pushSelectionHistory(
  state: SelectionHistoryState,
  assetId: string,
): SelectionHistoryState {
  if (!assetId) return state;
  if (state.index >= 0 && state.entries[state.index] === assetId) {
    return state;
  }
  const head = state.entries.slice(0, state.index + 1);
  return {
    entries: [...head, assetId],
    index: head.length,
  };
}

export function canUndoSelection(state: SelectionHistoryState): boolean {
  return state.index > 0;
}

export function canRedoSelection(state: SelectionHistoryState): boolean {
  return state.index >= 0 && state.index < state.entries.length - 1;
}

export function undoSelection(state: SelectionHistoryState): {
  readonly state: SelectionHistoryState;
  readonly assetId: string | null;
} {
  if (!canUndoSelection(state)) {
    return { state, assetId: null };
  }
  const nextIndex = state.index - 1;
  return {
    state: { ...state, index: nextIndex },
    assetId: state.entries[nextIndex] ?? null,
  };
}

export function redoSelection(state: SelectionHistoryState): {
  readonly state: SelectionHistoryState;
  readonly assetId: string | null;
} {
  if (!canRedoSelection(state)) {
    return { state, assetId: null };
  }
  const nextIndex = state.index + 1;
  return {
    state: { ...state, index: nextIndex },
    assetId: state.entries[nextIndex] ?? null,
  };
}

/**
 * Remove ocorrências de um asset excluído do histórico de seleção (Undo/Redo),
 * colapsando entradas adjacentes duplicadas e preservando ou fallbackando a seleção ativa.
 */
export function removeAssetFromSelectionHistory(
  state: SelectionHistoryState,
  removedAssetId: string,
  fallbackAssetId = '',
): SelectionHistoryState {
  const currentSelected = state.index >= 0 ? (state.entries[state.index] ?? '') : '';
  const filtered: string[] = [];
  let remappedCurrentIndex = -1;

  for (let i = 0; i < state.entries.length; i += 1) {
    const id = state.entries[i]!;
    if (id === removedAssetId) continue;

    if (filtered.length === 0 || filtered[filtered.length - 1] !== id) {
      filtered.push(id);
    }
    if (i === state.index) {
      remappedCurrentIndex = filtered.length - 1;
    }
  }

  if (currentSelected && currentSelected !== removedAssetId && remappedCurrentIndex >= 0) {
    return {
      entries: filtered,
      index: remappedCurrentIndex,
    };
  }

  if (fallbackAssetId) {
    if (filtered.length === 0) {
      return { entries: [fallbackAssetId], index: 0 };
    }
    if (filtered[filtered.length - 1] === fallbackAssetId) {
      return { entries: filtered, index: filtered.length - 1 };
    }
    return {
      entries: [...filtered, fallbackAssetId],
      index: filtered.length,
    };
  }

  if (filtered.length === 0) {
    return { entries: [], index: -1 };
  }

  return {
    entries: filtered,
    index: Math.min(Math.max(state.index, 0), filtered.length - 1),
  };
}
