export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly format: string;
}

export interface ResizeOptions {
  readonly width?: number;
  readonly height?: number;
  readonly fit?: 'cover' | 'contain' | 'fill' | 'inside' | 'outside';
}

export interface TextOverlayOptions {
  readonly text: string;
  readonly fontSize?: number;
  readonly x?: number;
  readonly y?: number;
  readonly color?: string;
  readonly bgColor?: string;
}

export interface DeterministicAdjustmentParams {
  readonly brightness?: number;
  readonly contrast?: number;
  readonly saturation?: number;
  readonly rotate?: number;
  readonly flipHorizontal?: boolean;
  readonly flipVertical?: boolean;
  readonly resize?: ResizeOptions;
  readonly textOverlay?: TextOverlayOptions;
  readonly outputFormat?: 'png' | 'jpeg' | 'webp';
}

export interface ImageArtifactIntegrity {
  readonly path: string;
  readonly mime: ImageMimeType;
  readonly bytes: number;
  readonly sha256: string;
  readonly dimensions: ImageDimensions;
}

export interface ImageProcessingResult {
  readonly durationMs: number;
  readonly originalPreserved: boolean;
  readonly inputSha256: string;
  readonly output: ImageArtifactIntegrity;
}

/** Contrato para processamento determinístico local (Sharp). */
export interface IDeterministicProcessor {
  inspectImage(inputPath: string): Promise<ImageArtifactIntegrity>;
  applyAdjustments(
    inputPath: string,
    outputPath: string,
    params: DeterministicAdjustmentParams,
  ): Promise<ImageProcessingResult>;
}
