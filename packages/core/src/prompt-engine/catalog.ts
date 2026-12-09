import type {
  StudioCommandDefinition,
  StudioCommandId,
  StudioGroupDefinition,
  StudioGroupId,
} from '@nando/contracts';

export const STUDIO_GROUPS: readonly StudioGroupDefinition[] = [
  {
    id: 'professional',
    label: 'Professional Studio',
    description: 'Aprimoramento técnico, restauração e retoque fotográfico.',
    sidebarSection: 'edit',
    exclusive: false,
  },
  {
    id: 'camera',
    label: 'Camera Studio',
    description: 'Ângulos cinematográficos e enquadramentos de lente (máx. 1 ativo).',
    sidebarSection: 'camera',
    exclusive: true,
  },
  {
    id: 'lighting',
    label: 'Lighting Studio',
    description: 'Direção e atmosfera de iluminação profissional (máx. 1 ativo).',
    sidebarSection: 'lights',
    exclusive: true,
  },
  {
    id: 'creative',
    label: 'Creative Studio',
    description: 'Estilos visuais artísticos e fotorrealismo (máx. 1 ativo).',
    sidebarSection: 'styles',
    exclusive: true,
  },
  {
    id: 'product',
    label: 'Product Studio',
    description: 'Fotografia comercial, packshots e campanhas de produto.',
    sidebarSection: 'styles',
    exclusive: false,
  },
  {
    id: 'architecture',
    label: 'Architecture Studio',
    description: 'Visualização arquitetônica, interiores, paisagismo e imóveis.',
    sidebarSection: 'styles',
    exclusive: false,
  },
  {
    id: 'social',
    label: 'Social Studio',
    description: 'Formatos criativos para redes sociais, thumbnails e banners.',
    sidebarSection: 'styles',
    exclusive: false,
  },
  {
    id: 'composition',
    label: 'Composition Studio',
    description: 'Remoção, adição, fundo e expansão de cena.',
    sidebarSection: 'layers',
    exclusive: false,
  },
];

export const STUDIO_COMMANDS: readonly StudioCommandDefinition[] = [
  // 1. Professional Studio (5)
  {
    id: '/proedit',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Edição Profissional',
    shortDescription: 'Balanceamento tonal, microcontraste e acabamento editorial.',
    visualAccent: '#3b82f6',
    visualPreviewTag: 'PRO EDIT',
    technicalDirective:
      'Apply professional studio color grading, balanced exposure, micro-contrast refinement, and crisp tonal separation.',
    preservationHint: 'Keep natural skin tones and authentic subject geometry intact.',
  },
  {
    id: '/restore',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Restaurar Foto',
    shortDescription: 'Remove riscos, manchas, dobras e desbotamento de fotos antigas.',
    visualAccent: '#10b981',
    visualPreviewTag: 'RESTORE',
    technicalDirective:
      'Restore damaged or vintage photograph by repairing scratches, dust, creases, fading, and compression artifacts.',
    preservationHint: 'Faithfully reconstruct original facial features and historical details without inventing new elements.',
  },
  {
    id: '/retouch',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Retoque Editorial',
    shortDescription: 'Suavização natural de pele mantendo textura e poros reais.',
    visualAccent: '#ec4899',
    visualPreviewTag: 'RETOUCH',
    technicalDirective:
      'Perform high-end editorial skin and surface retouching while retaining authentic pores, hair strands, and micro-texture.',
    preservationHint: 'Never alter facial structure, expressions, or distinctive identity traits.',
  },
  {
    id: '/upscale',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Super Resolução',
    shortDescription: 'Amplia nitidez, definição de bordas e riqueza de microdetalhes.',
    visualAccent: '#06b6d4',
    visualPreviewTag: 'UPSCALE 4K',
    technicalDirective:
      'Enhance apparent resolution with razor-sharp edge definition, fine fabric weave, and clean high-frequency micro-details.',
    preservationHint: 'Avoid plastic smoothing or hallucinated artifacts.',
  },
  {
    id: '/denoise',
    studio: 'professional',
    sidebarSection: 'edit',
    label: 'Redução de Ruído',
    shortDescription: 'Elimina granulação ISO alta preservando contornos.',
    visualAccent: '#6366f1',
    visualPreviewTag: 'DENOISE',
    technicalDirective:
      'Remove high-ISO luminance and chroma noise cleanly while preserving edge sharpness and shadow detail.',
    preservationHint: 'Keep subtle natural film texture without smudging details.',
  },

  // 2. Camera Studio (5)
  {
    id: '/wormview',
    studio: 'camera',
    sidebarSection: 'camera',
    label: 'Contra-plongée (Worm View)',
    shortDescription: 'Ângulo baixo olhando para cima, dando imponência e escala.',
    visualAccent: '#f97316',
    visualPreviewTag: 'LOW ANGLE',
    technicalDirective:
      'Reframe with a dramatic low-angle worm-eye camera perspective looking upward to emphasize scale and presence.',
    preservationHint: 'Maintain anatomically coherent proportions under perspective shift.',
  },
  {
    id: '/dutchangle',
    studio: 'camera',
    sidebarSection: 'camera',
    label: 'Ângulo Holandês',
    shortDescription: 'Inclinação de horizonte cinematográfica para tensão dinâmica.',
    visualAccent: '#eab308',
    visualPreviewTag: 'DUTCH TILT',
    technicalDirective:
      'Compose using a dynamic Dutch-angle tilted horizon (12-18 degrees) for cinematic tension and motion.',
    preservationHint: 'Keep main subject clearly framed and balanced.',
    defaultParams: { tiltDegrees: 15 },
  },
  {
    id: '/macro',
    studio: 'camera',
    sidebarSection: 'camera',
    label: 'Lente Macro',
    shortDescription: 'Aproximação extrema destacando texturas e bokeh cremoso.',
    visualAccent: '#14b8a6',
    visualPreviewTag: 'MACRO 1:1',
    technicalDirective:
      'Capture in tight macro close-up perspective revealing fine surface textures with razor-thin focal plane and creamy bokeh.',
    preservationHint: 'Keep focal point locked on primary subject details.',
  },
  {
    id: '/topdown',
    studio: 'camera',
    sidebarSection: 'camera',
    label: 'Flat Lay (Top-Down)',
    shortDescription: 'Câmera 90° perpendicular de cima para baixo.',
    visualAccent: '#84cc16',
    visualPreviewTag: 'TOP DOWN',
    technicalDirective:
      'Shoot from an orthogonal 90-degree top-down flat-lay overhead camera angle with clean geometric alignment.',
    preservationHint: 'Preserve object proportions without keystone distortion.',
  },
  {
    id: '/birdsview',
    studio: 'camera',
    sidebarSection: 'camera',
    label: 'Vista Aérea (Bird View)',
    shortDescription: 'Perspectiva elevada panorâmica mostrando contexto espacial.',
    visualAccent: '#0ea5e9',
    visualPreviewTag: 'BIRD EYE',
    technicalDirective:
      'Frame from an elevated bird-eye aerial vantage point revealing spatial depth and environmental context.',
    preservationHint: 'Preserve architectural and terrain continuity.',
  },

  // 3. Lighting Studio (4)
  {
    id: '/cinematic',
    studio: 'lighting',
    sidebarSection: 'lights',
    label: 'Luz Cinematográfica',
    shortDescription: 'Contraste dramático estilo filme com sombras modeladas.',
    visualAccent: '#ef4444',
    visualPreviewTag: 'CINEMA',
    technicalDirective:
      'Apply cinematic three-point Hollywood key/fill lighting with sculpted shadows, rich roll-off, and atmospheric depth.',
    preservationHint: 'Keep subject facial features clearly legible.',
  },
  {
    id: '/goldenhour',
    studio: 'lighting',
    sidebarSection: 'lights',
    label: 'Golden Hour',
    shortDescription: 'Luz dourada quente de fim de tarde com brilho suave.',
    visualAccent: '#f59e0b',
    visualPreviewTag: 'GOLDEN HR',
    technicalDirective:
      'Bathe the scene in warm golden-hour sunlight with low-angle amber highlights and soft elongated shadows.',
    preservationHint: 'Keep natural color harmony without over-saturating skin.',
  },
  {
    id: '/rimlight',
    studio: 'lighting',
    sidebarSection: 'lights',
    label: 'Rim Light (Recorte)',
    shortDescription: 'Luz de contorno traseira separando o sujeito do fundo.',
    visualAccent: '#a855f7',
    visualPreviewTag: 'RIM LIGHT',
    technicalDirective:
      'Add crisp studio rim lighting along the silhouette edges to separate the subject cleanly from the background.',
    preservationHint: 'Avoid blowing out hair or edge highlights.',
  },
  {
    id: '/volumelight',
    studio: 'lighting',
    sidebarSection: 'lights',
    label: 'Luz Volumétrica',
    shortDescription: 'Feixes de luz atmosférica e raios visíveis no ambiente.',
    visualAccent: '#22d3ee',
    visualPreviewTag: 'VOLUMETRIC',
    technicalDirective:
      'Introduce atmospheric volumetric light shafts and subtle haze beams carving depth through the scene.',
    preservationHint: 'Preserve subject clarity through atmospheric haze.',
  },

  // 4. Creative Studio (5)
  {
    id: '/cartoon3d',
    studio: 'creative',
    sidebarSection: 'styles',
    label: 'Animação 3D',
    shortDescription: 'Estética estilizada de filme 3D com materiais PBR suaves.',
    visualAccent: '#fb7185',
    visualPreviewTag: '3D TOON',
    technicalDirective:
      'Stylize as a high-budget 3D animated feature render with soft subsurface scattering, expressive eyes, and clean PBR shading.',
    preservationHint: 'Keep recognizable likeness, pose, and outfit colors.',
  },
  {
    id: '/anime',
    studio: 'creative',
    sidebarSection: 'styles',
    label: 'Anime Cinematográfico',
    shortDescription: 'Traço limpo japonês com cel-shading detalhado e cores vibrantes.',
    visualAccent: '#f43f5e',
    visualPreviewTag: 'ANIME',
    technicalDirective:
      'Transform into modern theatrical anime art style with crisp linework, cel-shaded highlights, and painterly background.',
    preservationHint: 'Preserve recognizable expression, hairstyle, and composition.',
  },
  {
    id: '/watercolor',
    studio: 'creative',
    sidebarSection: 'styles',
    label: 'Aquarela Artística',
    shortDescription: 'Pinceladas orgânicas translúcidas em papel texturizado.',
    visualAccent: '#38bdf8',
    visualPreviewTag: 'WATERCOLOR',
    technicalDirective:
      'Render as an expressive fine-art watercolor painting with translucent pigment washes and cold-press paper grain.',
    preservationHint: 'Keep main subject silhouette and focal composition.',
  },
  {
    id: '/photoreal',
    studio: 'creative',
    sidebarSection: 'styles',
    label: 'Fotorrealismo Puro',
    shortDescription: 'Fidelidade óptica máxima de câmera full-frame real.',
    visualAccent: '#34d399',
    visualPreviewTag: 'PHOTOREAL',
    technicalDirective:
      'Render with authentic full-frame DSLR photographic realism, physical light behavior, and zero synthetic CGI look.',
    preservationHint: 'Prioritize natural imperfections and realistic optical grain.',
  },
  {
    id: '/miniature',
    studio: 'creative',
    sidebarSection: 'styles',
    label: 'Efeito Miniatura (Tilt-Shift)',
    shortDescription: 'Desfoque seletivo simulando maquete em escala reduzida.',
    visualAccent: '#fbbf24',
    visualPreviewTag: 'MINIATURE',
    technicalDirective:
      'Apply tilt-shift selective focus plane above and below the subject to create a tactile miniature diorama illusion.',
    preservationHint: 'Keep central subject tack-sharp.',
  },

  // 5. Product Studio (4)
  {
    id: '/productshot',
    studio: 'product',
    sidebarSection: 'styles',
    label: 'Foto de Produto',
    shortDescription: 'Mesa de estúdio limpa com reflexos controlados.',
    visualAccent: '#60a5fa',
    visualPreviewTag: 'PRODUCT',
    technicalDirective:
      'Stage as a clean commercial studio product shot with controlled specular highlights, softbox gradients, and grounded contact shadow.',
    preservationHint: 'Preserve exact product labels, logos, and proportions.',
  },
  {
    id: '/luxuryshot',
    studio: 'product',
    sidebarSection: 'styles',
    label: 'Campanha de Luxo',
    shortDescription: 'Materiais nobres, contraste sofisticado e estética premium.',
    visualAccent: '#d97706',
    visualPreviewTag: 'LUXURY',
    technicalDirective:
      'Compose an ultra-luxury brand campaign look featuring dark obsidian or marble textures, precision rim reflections, and refined mood.',
    preservationHint: 'Keep product branding and geometry 100% faithful.',
  },
  {
    id: '/packshot',
    studio: 'product',
    sidebarSection: 'styles',
    label: 'Packshot E-commerce',
    shortDescription: 'Enquadramento frontal neutro ideal para catálogo e loja.',
    visualAccent: '#94a3b8',
    visualPreviewTag: 'PACKSHOT',
    technicalDirective:
      'Produce a standardized e-commerce packshot on a clean neutral studio sweep with even shadowless illumination.',
    preservationHint: 'Keep packaging typography and barcode areas undistorted.',
  },
  {
    id: '/advertising',
    studio: 'product',
    sidebarSection: 'styles',
    label: 'Publicidade Comercial',
    shortDescription: 'Composição impactante pronta para key visual de anúncio.',
    visualAccent: '#f472b6',
    visualPreviewTag: 'AD KEYVIS',
    technicalDirective:
      'Design a high-impact commercial advertising key visual with hero staging, dynamic depth, and clean negative space for copy.',
    preservationHint: 'Keep hero product sharp and accurately proportioned.',
  },

  // 6. Architecture Studio (4)
  {
    id: '/archviz',
    studio: 'architecture',
    sidebarSection: 'styles',
    label: 'ArchViz Fotorrealista',
    shortDescription: 'Renderização arquitetônica com materiais físicos e iluminação global.',
    visualAccent: '#2dd4bf',
    visualPreviewTag: 'ARCHVIZ',
    technicalDirective:
      'Render as photorealistic architectural visualization with physically accurate concrete, glass, wood, and global illumination.',
    preservationHint: 'Maintain straight vertical architectural lines.',
  },
  {
    id: '/interiordesign',
    studio: 'architecture',
    sidebarSection: 'styles',
    label: 'Design de Interiores',
    shortDescription: 'Ambiente interno acolhedor com curadoria editorial.',
    visualAccent: '#fb923c',
    visualPreviewTag: 'INTERIOR',
    technicalDirective:
      'Style as an editorial interior design magazine photograph with balanced daylight, tactile textiles, and curated decor.',
    preservationHint: 'Respect room layout and structural walls.',
  },
  {
    id: '/landscape',
    studio: 'architecture',
    sidebarSection: 'styles',
    label: 'Paisagismo & Externa',
    shortDescription: 'Valorização de jardins, fachadas e atmosfera natural.',
    visualAccent: '#4ade80',
    visualPreviewTag: 'LANDSCAPE',
    technicalDirective:
      'Enhance exterior landscaping with lush natural foliage, balanced sky exposure, and harmonious pathway lighting.',
    preservationHint: 'Keep existing building facade and property boundaries intact.',
  },
  {
    id: '/realestate',
    studio: 'architecture',
    sidebarSection: 'styles',
    label: 'Imobiliário HDR',
    shortDescription: 'Clareza ampla e equilibrada para vitrines de imóveis.',
    visualAccent: '#38bdf8',
    visualPreviewTag: 'REAL ESTATE',
    technicalDirective:
      'Deliver crisp HDR real-estate photography balancing bright window exteriors with clean, inviting interior exposures.',
    preservationHint: 'Avoid distorted wide-angle stretching or fake furniture.',
  },

  // 7. Social Studio (5)
  {
    id: '/sticker',
    studio: 'social',
    sidebarSection: 'styles',
    label: 'Sticker Recortado',
    shortDescription: 'Adesivo com borda branca limpa pronto para WhatsApp/Telegram.',
    visualAccent: '#facc15',
    visualPreviewTag: 'STICKER',
    technicalDirective:
      'Format as a die-cut vector-clean sticker with bold white contour border and isolated silhouette.',
    preservationHint: 'Keep main subject centered with clear edges.',
  },
  {
    id: '/meme',
    studio: 'social',
    sidebarSection: 'styles',
    label: 'Formato Meme',
    shortDescription: 'Expressividade exagerada e enquadramento clássico viral.',
    visualAccent: '#a3e635',
    visualPreviewTag: 'MEME',
    technicalDirective:
      'Frame with punchy comedic emphasis, clear facial reaction, and clean space for caption readability.',
    preservationHint: 'Keep subject recognizable and expressive.',
  },
  {
    id: '/thumbnail',
    studio: 'social',
    sidebarSection: 'styles',
    label: 'Thumbnail YouTube',
    shortDescription: 'Alto contraste, separação de fundo e impacto em miniatura.',
    visualAccent: '#ef4444',
    visualPreviewTag: 'THUMBNAIL',
    technicalDirective:
      'Compose a high-CTR YouTube thumbnail with strong subject separation, vibrant color contrast, and uncluttered focal zone.',
    preservationHint: 'Keep faces sharp and expressive even at small preview sizes.',
  },
  {
    id: '/banner',
    studio: 'social',
    sidebarSection: 'styles',
    label: 'Banner Panorâmico',
    shortDescription: 'Composição horizontal ampla com respiro lateral.',
    visualAccent: '#818cf8',
    visualPreviewTag: 'BANNER',
    technicalDirective:
      'Arrange in a wide panoramic banner layout with balanced negative space for headline placement.',
    preservationHint: 'Avoid cropping key subject elements near edges.',
  },
  {
    id: '/socialpost',
    studio: 'social',
    sidebarSection: 'styles',
    label: 'Post Social Feed',
    shortDescription: 'Estética moderna otimizada para Instagram/LinkedIn.',
    visualAccent: '#ec4899',
    visualPreviewTag: 'SOCIAL POST',
    technicalDirective:
      'Create a polished social media feed visual with clean framing, modern tonal harmony, and thumb-stopping contrast.',
    preservationHint: 'Keep core subject centered in safe feed margins.',
  },

  // 8. Composition Studio (5)
  {
    id: '/removeobject',
    studio: 'composition',
    sidebarSection: 'layers',
    label: 'Remover Objeto',
    shortDescription: 'Remove elementos indesejados preenchendo o fundo coerentemente.',
    visualAccent: '#f87171',
    visualPreviewTag: 'REMOVE OBJ',
    technicalDirective:
      'Cleanly remove unwanted distracting objects or people and seamlessly reconstruct the occluded background textures.',
    preservationHint: 'Leave surrounding lighting, shadows, and main subject completely untouched.',
  },
  {
    id: '/addobject',
    studio: 'composition',
    sidebarSection: 'layers',
    label: 'Adicionar Elemento',
    shortDescription: 'Insere novo objeto respeitando luz, perspectiva e sombra.',
    visualAccent: '#4ade80',
    visualPreviewTag: 'ADD OBJ',
    technicalDirective:
      'Integrate the requested new element naturally into the scene matching perspective, light direction, cast shadow, and depth of field.',
    preservationHint: 'Preserve existing scene composition and subject identity.',
  },
  {
    id: '/background',
    studio: 'composition',
    sidebarSection: 'layers',
    label: 'Trocar Fundo',
    shortDescription: 'Substitui o cenário mantendo recorte preciso e luz ambiente.',
    visualAccent: '#60a5fa',
    visualPreviewTag: 'BACKGROUND',
    technicalDirective:
      'Replace the background environment cleanly with accurate hair/edge matting and realistic ambient light wrap on the foreground subject.',
    preservationHint: 'Keep foreground subject pose, clothing, and lighting coherent.',
  },
  {
    id: '/outpaint',
    studio: 'composition',
    sidebarSection: 'layers',
    label: 'Expandir Cena (Outpaint)',
    shortDescription: 'Amplia as bordas da imagem estendendo o cenário original.',
    visualAccent: '#c084fc',
    visualPreviewTag: 'OUTPAINT',
    technicalDirective:
      'Extend the canvas borders outward seamlessly, continuing horizon lines, textures, and lighting from the original frame.',
    preservationHint: 'Do not alter pixels inside the original core frame.',
  },
  {
    id: '/inpaint',
    studio: 'composition',
    sidebarSection: 'layers',
    label: 'Edição Local (Inpaint)',
    shortDescription: 'Altera apenas a região solicitada preservando o restante.',
    visualAccent: '#2dd4bf',
    visualPreviewTag: 'INPAINT',
    technicalDirective:
      'Perform targeted localized editing strictly on the specified area while blending edges invisibly with surrounding pixels.',
    preservationHint: 'Keep all unedited regions identical to the source image.',
  },
];

const GROUP_MAP = new Map<StudioGroupId, StudioGroupDefinition>(
  STUDIO_GROUPS.map((group) => [group.id, group]),
);

const COMMAND_MAP = new Map<StudioCommandId, StudioCommandDefinition>(
  STUDIO_COMMANDS.map((cmd) => [cmd.id, cmd]),
);

export function isStudioCommandId(value: string): value is StudioCommandId {
  return COMMAND_MAP.has(value as StudioCommandId);
}

export function getStudioGroupById(id: StudioGroupId): StudioGroupDefinition | undefined {
  return GROUP_MAP.get(id);
}

export function getCommandById(id: StudioCommandId): StudioCommandDefinition | undefined {
  return COMMAND_MAP.get(id);
}

export function getCommandsByStudio(studio: StudioGroupId): readonly StudioCommandDefinition[] {
  return STUDIO_COMMANDS.filter((cmd) => cmd.studio === studio);
}
