import type {
  PhotographicParams,
  PreservationProtocol,
  PromptCompositionInput,
  SmartPresetRecord,
} from '@nando/contracts';

export const DEFAULT_PHOTOGRAPHIC_PARAMS: PhotographicParams = {
  mainSubject: 'auto',
  intensity: 25,
  aspectRatio: 'original',
  focalLength: 'auto',
  depthOfField: 'auto',
  quality: 'high_definition',
};

export const DEFAULT_PRESERVATION_PROTOCOL: PreservationProtocol = {
  preserveIdentityAndPhysiognomy: true,
  preserveClothingAndAccessories: true,
  preserveSceneAndUnaffectedObjects: true,
  preserveOriginalColorsWhenCompatible: false,
  requestTransparentBackground: false,
};

export function createDefaultPromptInput(mode: 'generate' | 'edit' = 'edit'): PromptCompositionInput {
  return {
    mode,
    commands: [],
    photographic: { ...DEFAULT_PHOTOGRAPHIC_PARAMS },
    preservation: { ...DEFAULT_PRESERVATION_PROTOCOL },
    artisticDirection: '',
  };
}

export const BUILTIN_SMART_PRESETS: readonly SmartPresetRecord[] = [
  {
    id: 'fotografia-premium',
    name: 'Fotografia premium',
    description: 'Edição editorial equilibrada com luz cinematográfica e fotorrealismo.',
    builtIn: true,
    commands: ['/proedit', '/cinematic', '/photoreal'],
    photographic: {
      intensity: 25,
      focalLength: '50mm',
      depthOfField: 'medium_f4',
      quality: 'editorial_premium',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: true,
    },
    artisticDirection: '',
  },
  {
    id: 'cinema-hollywood',
    name: 'Cinema Hollywood',
    description: 'Luz dramática de cinema, ângulo dinâmico e finalização de estúdio.',
    builtIn: true,
    commands: ['/cinematic', '/dutchangle', '/proedit'],
    photographic: {
      intensity: 45,
      aspectRatio: '21:9',
      focalLength: '35mm',
      depthOfField: 'shallow_f1_4',
      quality: 'editorial_premium',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: false,
    },
    artisticDirection: 'Anamorphic widescreen theatrical film atmosphere.',
  },
  {
    id: 'memoria-restaurada',
    name: 'Memória restaurada',
    description: 'Restauração fiel de fotos antigas com redução de ruído e super resolução.',
    builtIn: true,
    commands: ['/restore', '/denoise', '/upscale'],
    photographic: {
      intensity: 20,
      aspectRatio: 'original',
      quality: 'ultra_detailed',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: true,
      preserveOriginalColorsWhenCompatible: true,
    },
    artisticDirection: '',
  },
  {
    id: 'personagem-3d',
    name: 'Personagem 3D',
    description: 'Estilização em animação 3D com recorte de luz de estúdio.',
    builtIn: true,
    commands: ['/cartoon3d', '/rimlight'],
    photographic: {
      intensity: 65,
      depthOfField: 'shallow_f1_4',
      quality: 'ultra_detailed',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: false,
    },
    artisticDirection: '',
  },
  {
    id: 'heroi-cinematografico',
    name: 'Herói cinematográfico',
    description: 'Ângulo imponente contra-plongée com raios de luz volumétrica.',
    builtIn: true,
    commands: ['/wormview', '/volumelight'],
    photographic: {
      intensity: 55,
      aspectRatio: '16:9',
      focalLength: '24mm',
      quality: 'advertising_high_end',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: false,
    },
    artisticDirection: '',
  },
  {
    id: 'publicidade-luxo',
    name: 'Publicidade de luxo',
    description: 'Campanha premium com luz de recorte e acabamento comercial.',
    builtIn: true,
    commands: ['/luxuryshot', '/rimlight', '/proedit'],
    photographic: {
      intensity: 40,
      aspectRatio: '4:5',
      focalLength: '85mm',
      depthOfField: 'shallow_f1_4',
      quality: 'advertising_high_end',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: false,
    },
    artisticDirection: '',
  },
  {
    id: 'futurista-neon',
    name: 'Futurista neon',
    description: 'Luz volumétrica intensa, ângulo holandês e fotorrealismo noturno.',
    builtIn: true,
    commands: ['/volumelight', '/dutchangle', '/photoreal'],
    photographic: {
      intensity: 70,
      aspectRatio: '16:9',
      focalLength: '35mm',
      quality: 'ultra_detailed',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: false,
    },
    artisticDirection: 'Subtle cyan and magenta neon atmospheric reflections.',
  },
  {
    id: 'ensaio-editorial',
    name: 'Ensaio editorial',
    description: 'Retoque natural de retrato com luz dourada e color grading profissional.',
    builtIn: true,
    commands: ['/retouch', '/goldenhour', '/proedit'],
    photographic: {
      intensity: 25,
      aspectRatio: '4:5',
      focalLength: '85mm',
      depthOfField: 'shallow_f1_4',
      quality: 'editorial_premium',
    },
    preservation: {
      preserveIdentityAndPhysiognomy: true,
      preserveClothingAndAccessories: true,
      preserveSceneAndUnaffectedObjects: true,
      preserveOriginalColorsWhenCompatible: true,
    },
    artisticDirection: '',
  },
];

export function getBuiltinPresetById(id: string): SmartPresetRecord | undefined {
  return BUILTIN_SMART_PRESETS.find((p) => p.id === id);
}

/**
 * Converte um preset (nativo ou personalizado) em `PromptCompositionInput` completo.
 */
export function applySmartPreset(
  preset: SmartPresetRecord,
  mode: 'generate' | 'edit' = 'edit',
): PromptCompositionInput {
  return {
    mode,
    commands: [...preset.commands],
    photographic: {
      ...DEFAULT_PHOTOGRAPHIC_PARAMS,
      ...preset.photographic,
    },
    preservation: {
      ...DEFAULT_PRESERVATION_PROTOCOL,
      ...preset.preservation,
    },
    artisticDirection: preset.artisticDirection,
  };
}
