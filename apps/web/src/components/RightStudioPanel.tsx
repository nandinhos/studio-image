import type {
  AspectRatioOption,
  DepthOfFieldOption,
  FocalLengthOption,
  JobRecord,
  PhotographicParams,
  PreservationProtocol,
  QualityFinishOption,
  StudioCommandId,
} from '@nando/contracts';
import { getIntensityLabelPt } from '../state/nis-state.js';

export interface RightStudioPanelProps {
  readonly mode: 'generate' | 'edit';
  readonly activeCommands: readonly StudioCommandId[];
  readonly conflictNotice: string | null;
  readonly onRemoveCommand: (id: StudioCommandId) => void;
  readonly photographic: PhotographicParams;
  readonly onChangePhotographic: (patch: Partial<PhotographicParams>) => void;
  readonly preservation: PreservationProtocol;
  readonly onChangePreservation: (patch: Partial<PreservationProtocol>) => void;
  readonly artisticDirection: string;
  readonly onChangeArtisticDirection: (value: string) => void;
  readonly summaryBullets: readonly string[];
  readonly activeJob: JobRecord | null;
  readonly progressMessage: string | null;
  readonly onPreviewPrompt: () => Promise<void>;
  readonly onCopyPrompt: () => Promise<void>;
  readonly onOpenSavePreset: () => void;
  readonly onResetDefaults: () => void;
  readonly onRender: () => Promise<void>;
  readonly onCancelJob: (jobId: string) => Promise<void>;
}

export function RightStudioPanel(props: RightStudioPanelProps) {
  const intensityLabel = getIntensityLabelPt(props.photographic.intensity);
  const isJobActive = props.activeJob?.status === 'queued' || props.activeJob?.status === 'running';
  const canRender =
    !isJobActive && (props.activeCommands.length > 0 || props.artisticDirection.trim().length >= 3);

  return (
    <aside className="nis-right">
      <div className="section-block">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 className="section-title">Efeitos Ativos ({props.activeCommands.length})</h2>
          <button type="button" onClick={props.onResetDefaults} style={{ padding: '2px 7px', fontSize: '0.7rem' }}>
            Restaurar padrão
          </button>
        </div>

        {props.conflictNotice && <div className="notice-conflict">{props.conflictNotice}</div>}

        {props.activeCommands.length === 0 ? (
          <span className="meta-text">Selecione comandos na sidebar ou descreva a direção artística abaixo.</span>
        ) : (
          <div className="chip-list">
            {props.activeCommands.map((id) => (
              <span key={id} className="chip">
                {id}
                <button
                  type="button"
                  aria-label={`Remover ${id}`}
                  style={{ border: 'none', background: 'transparent', padding: '0 2px', fontSize: '0.72rem' }}
                  onClick={() => props.onRemoveCommand(id)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="section-block">
        <label className="slider-field">
          <div className="slider-header">
            <span>Intensidade</span>
            <strong>
              {props.photographic.intensity}% · {intensityLabel}
            </strong>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={props.photographic.intensity}
            onChange={(e) => props.onChangePhotographic({ intensity: Number(e.target.value) })}
          />
        </label>

        <label className="row meta-text" style={{ fontWeight: 600, color: 'var(--text)' }}>
          <input
            type="checkbox"
            checked={props.preservation.preserveIdentityAndPhysiognomy}
            onChange={(e) => props.onChangePreservation({ preserveIdentityAndPhysiognomy: e.target.checked })}
          />
          Preservar rosto e identidade
        </label>
      </div>

      <div className="section-block">
        <h2 className="section-title">Parâmetros Fotográficos</h2>

        <label className="slider-field">
          <span className="meta-text">Objeto principal</span>
          <input
            type="text"
            value={props.photographic.mainSubject === 'auto' ? '' : props.photographic.mainSubject}
            placeholder="Detectar automaticamente"
            onChange={(e) =>
              props.onChangePhotographic({ mainSubject: e.target.value.trim() ? e.target.value : 'auto' })
            }
          />
        </label>

        <div className="row">
          <label className="slider-field" style={{ flex: 1 }}>
            <span className="meta-text">Proporção</span>
            <select
              value={props.photographic.aspectRatio}
              onChange={(e) => props.onChangePhotographic({ aspectRatio: e.target.value as AspectRatioOption })}
            >
              <option value="original">Original (Manter)</option>
              <option value="1:1">1:1 (Quadrada)</option>
              <option value="4:5">4:5 (Instagram)</option>
              <option value="9:16">9:16 (Stories)</option>
              <option value="16:9">16:9 (Widescreen)</option>
              <option value="21:9">21:9 (Cinema)</option>
            </select>
          </label>

          <label className="slider-field" style={{ flex: 1 }}>
            <span className="meta-text">Distância focal</span>
            <select
              value={props.photographic.focalLength}
              onChange={(e) => props.onChangePhotographic({ focalLength: e.target.value as FocalLengthOption })}
            >
              <option value="auto">Automática</option>
              <option value="24mm">24mm Grande-angular</option>
              <option value="35mm">35mm Cinema</option>
              <option value="50mm">50mm Normal</option>
              <option value="85mm">85mm Retrato</option>
              <option value="135mm">135mm Telefoto</option>
            </select>
          </label>
        </div>

        <div className="row">
          <label className="slider-field" style={{ flex: 1 }}>
            <span className="meta-text">Profundidade de campo</span>
            <select
              value={props.photographic.depthOfField}
              onChange={(e) => props.onChangePhotographic({ depthOfField: e.target.value as DepthOfFieldOption })}
            >
              <option value="auto">Automática</option>
              <option value="shallow_f1_4">f/1.4 Bokeh intenso</option>
              <option value="medium_f4">f/4 Equilibrada</option>
              <option value="deep_f11">f/11 Tudo em foco</option>
            </select>
          </label>

          <label className="slider-field" style={{ flex: 1 }}>
            <span className="meta-text">Finalização</span>
            <select
              value={props.photographic.quality}
              onChange={(e) => props.onChangePhotographic({ quality: e.target.value as QualityFinishOption })}
            >
              <option value="high_definition">Alta definição</option>
              <option value="ultra_detailed">Ultra detalhada</option>
              <option value="editorial_premium">Editorial premium</option>
              <option value="advertising_high_end">Publicidade alto nível</option>
            </select>
          </label>
        </div>
      </div>

      <div className="section-block">
        <h2 className="section-title">Protocolo de Preservação</h2>
        <label className="row meta-text">
          <input
            type="checkbox"
            checked={props.preservation.preserveClothingAndAccessories}
            onChange={(e) => props.onChangePreservation({ preserveClothingAndAccessories: e.target.checked })}
          />
          Preservar roupas e acessórios
        </label>
        <label className="row meta-text">
          <input
            type="checkbox"
            checked={props.preservation.preserveSceneAndUnaffectedObjects}
            onChange={(e) => props.onChangePreservation({ preserveSceneAndUnaffectedObjects: e.target.checked })}
          />
          Preservar cenário e objetos não afetados
        </label>
        <label className="row meta-text">
          <input
            type="checkbox"
            checked={props.preservation.preserveOriginalColorsWhenCompatible}
            onChange={(e) => props.onChangePreservation({ preserveOriginalColorsWhenCompatible: e.target.checked })}
          />
          Preservar cores originais quando compatíveis
        </label>
        <label className="row meta-text">
          <input
            type="checkbox"
            checked={props.preservation.requestTransparentBackground}
            onChange={(e) => props.onChangePreservation({ requestTransparentBackground: e.target.checked })}
          />
          Solicitar fundo transparente
        </label>
      </div>

      <div className="section-block">
        <h2 className="section-title">Direção Artística Complementar</h2>
        <textarea
          placeholder="Instruções livres adicionais (ex: iluminação suave vindo da janela à esquerda)..."
          value={props.artisticDirection}
          onChange={(e) => props.onChangeArtisticDirection(e.target.value)}
        />
      </div>

      <div className="section-block">
        <h2 className="section-title">Revisão &amp; Renderização</h2>
        {props.summaryBullets.map((item, idx) => (
          <div key={idx} className="meta-text">
            • {item}
          </div>
        ))}

        <div className="row">
          <button type="button" style={{ flex: 1 }} onClick={() => void props.onPreviewPrompt()}>
            Visualizar prompt técnico
          </button>
          <button type="button" onClick={() => void props.onCopyPrompt()}>
            Copiar prompt
          </button>
        </div>

        <div className="row">
          <button type="button" onClick={props.onOpenSavePreset}>
            Salvar preset
          </button>
          <button
            type="button"
            className="btn-primary"
            style={{ flex: 1 }}
            disabled={!canRender}
            onClick={() => void props.onRender()}
          >
            {props.mode === 'edit' ? 'Renderizar Edição' : 'Renderizar Imagem'}
          </button>
          {isJobActive && props.activeJob && (
            <button
              type="button"
              className="btn-danger"
              onClick={() => void props.onCancelJob(props.activeJob!.id)}
            >
              Cancelar
            </button>
          )}
        </div>

        {props.progressMessage && (
          <div className="status-banner" role="status">
            {props.progressMessage}
          </div>
        )}
      </div>
    </aside>
  );
}
