import type {
  AccountStatus,
  AuthMode,
  ProviderModelInfo,
  RateLimitSummary,
  RateLimitWindow,
} from '@nando/contracts';
import { isRecord, readBoolean, readNumber, readString } from './protocol-types.js';

function mapWindow(raw: unknown): RateLimitWindow | null {
  if (!isRecord(raw)) return null;
  const usedPercent = readNumber(raw, 'usedPercent');
  if (usedPercent === null) return null;
  return {
    usedPercent,
    windowDurationMins: readNumber(raw, 'windowDurationMins') ?? 0,
    resetsAtEpochSec: readNumber(raw, 'resetsAt') ?? 0,
  };
}

/**
 * Converte o payload de `account/rateLimits/read` ou `account/rateLimits/updated`
 * em `RateLimitSummary` sem expor qualquer PII (`accountId`).
 */
export function mapRateLimitsSnapshot(raw: unknown): RateLimitSummary | null {
  if (!isRecord(raw)) return null;
  const snapshot = isRecord(raw.rateLimits) ? raw.rateLimits : raw;
  const ordinaryUsageAllowed = readBoolean(raw, 'ordinaryUsageAllowed') ?? true;
  const primary = mapWindow(snapshot.primary);
  const secondary = mapWindow(snapshot.secondary);
  const credits = isRecord(snapshot.credits) ? snapshot.credits : null;
  const hasPaidCredits = credits ? (readBoolean(credits, 'hasCredits') ?? false) : false;

  if (primary === null && secondary === null && !isRecord(raw.rateLimits)) {
    return null;
  }

  return {
    ordinaryUsageAllowed,
    primary,
    secondary,
    hasPaidCredits,
  };
}

/**
 * Mapeia `account/read` + `account/rateLimits/read` para `AccountStatus` com redação total de PII.
 */
export function mapAccountStatus(accountRaw: unknown, rateLimitsRaw: unknown): AccountStatus {
  const root = isRecord(accountRaw) ? accountRaw : {};
  const account = isRecord(root.account) ? root.account : null;

  if (account === null) {
    return {
      authenticated: false,
      authMode: 'unauthenticated',
      planType: null,
      rateLimits: null,
    };
  }

  const accountType = readString(account, 'type');
  let authMode: AuthMode = 'unauthenticated';
  if (accountType === 'chatgpt') {
    authMode = 'chatgpt_individual';
  } else if (accountType === 'apiKey') {
    authMode = 'byok_api_key';
  } else {
    authMode = 'local_runtime';
  }

  return {
    authenticated: true,
    authMode,
    planType: readString(account, 'planType'),
    rateLimits: mapRateLimitsSnapshot(rateLimitsRaw),
  };
}

/**
 * Mapeia `model/list` filtrando modelos ocultos (`hidden: true`).
 */
export function mapModelsList(raw: unknown): readonly ProviderModelInfo[] {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    return [];
  }

  const models: ProviderModelInfo[] = [];
  for (const item of raw.data) {
    if (!isRecord(item)) continue;
    if (readBoolean(item, 'hidden') === true) continue;

    const id = readString(item, 'id') ?? readString(item, 'model');
    if (id === null) continue;

    const displayName = readString(item, 'displayName') ?? id;
    const isDefault = readBoolean(item, 'isDefault') ?? false;
    const rawModalities = Array.isArray(item.inputModalities) ? item.inputModalities : ['text'];
    const inputModalities: ('text' | 'image')[] = [];
    for (const mod of rawModalities) {
      if (mod === 'text' || mod === 'image') {
        inputModalities.push(mod);
      }
    }

    models.push({
      id,
      displayName,
      isDefault,
      inputModalities: inputModalities.length > 0 ? inputModalities : ['text'],
    });
  }

  return models;
}
