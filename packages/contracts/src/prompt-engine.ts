export type StudioGroupId =
  | 'professional'
  | 'camera'
  | 'lighting'
  | 'creative'
  | 'product'
  | 'architecture'
  | 'social'
  | 'composition';

export type SidebarSectionId =
  | 'upload'
  | 'edit'
  | 'camera'
  | 'styles'
  | 'lights'
  | 'layers'
  | 'projects';

export type StudioCommandId =
  // 1. Professional Studio (5)
  | '/proedit'
  | '/restore'
  | '/retouch'
  | '/upscale'
  | '/denoise'
  // 2. Camera Studio (5)
  | '/wormview'
  | '/dutchangle'
  | '/macro'
  | '/topdown'
  | '/birdsview'
  // 3. Lighting Studio (4)
  | '/cinematic'
  | '/goldenhour'
  | '/rimlight'
  | '/volumelight'
  // 4. Creative Studio (5)
  | '/cartoon3d'
  | '/anime'
  | '/watercolor'
  | '/photoreal'
  | '/miniature'
  // 5. Product Studio (4)
  | '/productshot'
  | '/luxuryshot'
  | '/packshot'
  | '/advertising'
  // 6. Architecture Studio (4)
  | '/archviz'
  | '/interiordesign'
  | '/landscape'
  | '/realestate'
  // 7. Social Studio (5)
  | '/sticker'
  | '/meme'
  | '/thumbnail'
  | '/banner'
  | '/socialpost'
  // 8. Composition Studio (5)
  | '/removeobject'
  | '/addobject'
  | '/background'
  | '/outpaint'
  | '/inpaint';

export type IntensityBand = 'subtle' | 'balanced' | 'intense';

export type AspectRatioOption = 'original' | '1:1' | '4:5' | '9:16' | '16:9' | '21:9';

export type FocalLengthOption = 'auto' | '24mm' | '35mm' | '50mm' | '85mm' | '135mm';

export type DepthOfFieldOption = 'auto' | 'shallow_f1_4' | 'medium_f4' | 'deep_f11';

export type QualityFinishOption =
  | 'high_definition'
  | 'ultra_detailed'
  | 'editorial_premium'
  | 'advertising_high_end';

export interface PhotographicParams {
  readonly mainSubject: string;
  readonly intensity: number;
  readonly aspectRatio: AspectRatioOption;
  readonly focalLength: FocalLengthOption;
  readonly depthOfField: DepthOfFieldOption;
  readonly quality: QualityFinishOption;
}

export interface PreservationProtocol {
  readonly preserveIdentityAndPhysiognomy: boolean;
  readonly preserveClothingAndAccessories: boolean;
  readonly preserveSceneAndUnaffectedObjects: boolean;
  readonly preserveOriginalColorsWhenCompatible: boolean;
  readonly requestTransparentBackground: boolean;
}

export interface StudioGroupDefinition {
  readonly id: StudioGroupId;
  readonly label: string;
  readonly description: string;
  readonly sidebarSection: SidebarSectionId;
  readonly exclusive: boolean;
}

export interface StudioCommandDefinition {
  readonly id: StudioCommandId;
  readonly studio: StudioGroupId;
  readonly sidebarSection: SidebarSectionId;
  readonly label: string;
  readonly shortDescription: string;
  readonly visualAccent: string;
  readonly visualPreviewTag: string;
  readonly technicalDirective: string;
  readonly preservationHint: string;
  readonly defaultParams?: Readonly<Record<string, string | number | boolean>>;
}

export interface SmartPresetRecord {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly builtIn: boolean;
  readonly commands: readonly StudioCommandId[];
  readonly photographic: Partial<PhotographicParams>;
  readonly preservation: Partial<PreservationProtocol>;
  readonly artisticDirection: string;
  readonly createdAt?: string;
}

export interface CommandConflict {
  readonly group: StudioGroupId;
  readonly conflictingCommands: readonly StudioCommandId[];
  readonly message: string;
}

export interface PromptCompositionInput {
  readonly mode: 'generate' | 'edit';
  readonly commands: readonly StudioCommandId[];
  readonly photographic: PhotographicParams;
  readonly preservation: PreservationProtocol;
  readonly artisticDirection?: string;
  readonly commandOverrides?: Partial<Record<StudioCommandId, Readonly<Record<string, string | number | boolean>>>>;
}

export interface ComposedPromptResult {
  readonly technicalPrompt: string;
  readonly summaryBullets: readonly string[];
  readonly intensityBand: IntensityBand;
  readonly appliedCommands: readonly StudioCommandDefinition[];
  readonly transparentBackground: boolean;
  readonly recommendedAspectRatio: AspectRatioOption;
}
