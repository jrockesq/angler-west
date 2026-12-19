import {
  FISH_SPECIES,
  FISH_SPECIES_MAP,
  type FishBehaviorState,
  type FishSpeciesId,
  type TurnMode,
} from '../data/fishData';

export interface LabSettings {
  previewMode: boolean;
  applyToLive: boolean;
  speciesId: FishSpeciesId;
  state: FishBehaviorState;
  waveSpeed: number;
  waveAmp: number;
  segments: number;
  showSpine: boolean;
  turnMode: TurnMode;
}

export interface LabCallbacks {
  onChange: (settings: LabSettings) => void;
  onTriggerNibble: () => void;
  onForceTurn: () => void;
}

export class LabControls {
  private readonly toggleBtn: HTMLButtonElement;
  private readonly drawer: HTMLDivElement;
  private readonly modePreviewBtn: HTMLButtonElement;
  private readonly modeLiveBtn: HTMLButtonElement;
  private readonly speciesSelect: HTMLSelectElement;
  private readonly stateButtons: Map<FishBehaviorState, HTMLButtonElement> = new Map();
  private readonly nibbleBtn: HTMLButtonElement;
  private readonly waveSpeedInput: HTMLInputElement;
  private readonly waveSpeedVal: HTMLSpanElement;
  private readonly waveAmpInput: HTMLInputElement;
  private readonly waveAmpVal: HTMLSpanElement;
  private readonly segmentsInput: HTMLInputElement;
  private readonly segmentsVal: HTMLSpanElement;
  private readonly spineCheck: HTMLInputElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly turnSelect: HTMLSelectElement;
  private readonly forceTurnBtn: HTMLButtonElement;

  private readonly settings: LabSettings;
  private readonly callbacks: LabCallbacks;
  private open = false;

  constructor(container: HTMLElement, callbacks: LabCallbacks) {
    this.callbacks = callbacks;

    const initialSpecies = FISH_SPECIES[0];
    this.settings = {
      previewMode: false,
      applyToLive: false,
      speciesId: initialSpecies.id,
      state: 'CRUISE',
      waveSpeed: initialSpecies.physics.cruiseWaveSpeed,
      waveAmp: initialSpecies.physics.cruiseWaveAmp,
      segments: initialSpecies.physics.segments,
      showSpine: false,
      turnMode: 'TURN_FRAME',
    };

    const anchor = document.createElement('div');
    anchor.className = 'lab-anchor';
    anchor.innerHTML = `
      <button type="button" class="aw-btn lab-toggle">Physics Lab</button>
      <div class="lab-drawer">
        <div class="lab-header">
          <div>
            <div class="lab-title">Rope Physics Lab</div>
            <div class="lab-subtitle">Head-Anchored Spine (t² Mask)</div>
          </div>
          <button type="button" class="aw-btn" data-action="close" style="padding:4px 8px;">✕</button>
        </div>

        <div class="lab-section">
          <div class="lab-label"><span>Target Mode</span></div>
          <div class="lab-grid-2">
            <button type="button" class="lab-chip" data-mode="preview">Lab Preview Fish</button>
            <button type="button" class="lab-chip" data-mode="live">Apply to Live</button>
          </div>
        </div>

        <div class="lab-section">
          <label class="lab-label" for="lab-species"><span>Species</span></label>
          <select id="lab-species" class="lab-select"></select>
        </div>

        <div class="lab-section">
          <div class="lab-label"><span>Behavior State</span></div>
          <div class="lab-grid-2">
            <button type="button" class="lab-chip" data-state="CRUISE">CRUISE</button>
            <button type="button" class="lab-chip" data-state="INSPECT">INSPECT / NIBBLE</button>
            <button type="button" class="lab-chip" data-state="HOOKED_SURGE">HOOKED SURGE</button>
            <button type="button" class="lab-chip" data-state="TIRED">TIRED</button>
          </div>
          <button type="button" class="aw-btn" data-action="nibble" style="margin-top:3px;">Trigger Dart-Nibble</button>
        </div>

        <div class="lab-section">
          <div class="lab-label">
            <span>waveSpeed</span>
            <span class="lab-val" data-val="waveSpeed">4.2</span>
          </div>
          <input class="lab-range" data-input="waveSpeed" type="range" min="0.5" max="16" step="0.1" />
        </div>

        <div class="lab-section">
          <div class="lab-label">
            <span>waveAmp</span>
            <span class="lab-val" data-val="waveAmp">2.5</span>
          </div>
          <input class="lab-range" data-input="waveAmp" type="range" min="0" max="12" step="0.1" />
        </div>

        <div class="lab-section">
          <div class="lab-label">
            <span>segments</span>
            <span class="lab-val" data-val="segments">18</span>
          </div>
          <input class="lab-range" data-input="segments" type="range" min="8" max="32" step="1" />
        </div>

        <label class="lab-check">
          <input type="checkbox" data-input="showSpine" />
          <span>Show Rope Spine & Mouth Anchor</span>
        </label>

        <div class="lab-section">
          <label class="lab-label" for="lab-turn"><span>Turn Style (A/B)</span></label>
          <select id="lab-turn" class="lab-select">
            <option value="INSTANT">Instant</option>
            <option value="SMOOTH_SQUASH">Smooth Squash</option>
            <option value="TURN_FRAME">3/4 Turn Frame</option>
          </select>
          <button type="button" class="aw-btn" data-action="force-turn">Force Turn</button>
        </div>

        <button type="button" class="aw-btn" data-action="reset">Reset Species Defaults</button>
      </div>
    `;

    this.toggleBtn = anchor.querySelector('.lab-toggle')!;
    this.drawer = anchor.querySelector('.lab-drawer')!;
    this.modePreviewBtn = anchor.querySelector('[data-mode="preview"]')!;
    this.modeLiveBtn = anchor.querySelector('[data-mode="live"]')!;
    this.speciesSelect = anchor.querySelector('#lab-species')!;
    this.nibbleBtn = anchor.querySelector('[data-action="nibble"]')!;
    this.waveSpeedInput = anchor.querySelector('[data-input="waveSpeed"]')!;
    this.waveSpeedVal = anchor.querySelector('[data-val="waveSpeed"]')!;
    this.waveAmpInput = anchor.querySelector('[data-input="waveAmp"]')!;
    this.waveAmpVal = anchor.querySelector('[data-val="waveAmp"]')!;
    this.segmentsInput = anchor.querySelector('[data-input="segments"]')!;
    this.segmentsVal = anchor.querySelector('[data-val="segments"]')!;
    this.spineCheck = anchor.querySelector('[data-input="showSpine"]')!;
    this.resetBtn = anchor.querySelector('[data-action="reset"]')!;
    this.turnSelect = anchor.querySelector('#lab-turn')!;
    this.forceTurnBtn = anchor.querySelector('[data-action="force-turn"]')!;

    for (const species of FISH_SPECIES) {
      const opt = document.createElement('option');
      opt.value = species.id;
      opt.textContent = species.name;
      this.speciesSelect.appendChild(opt);
    }

    const states: FishBehaviorState[] = ['CRUISE', 'INSPECT', 'HOOKED_SURGE', 'TIRED'];
    for (const st of states) {
      const btn = anchor.querySelector(`[data-state="${st}"]`) as HTMLButtonElement;
      this.stateButtons.set(st, btn);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.settings.state = st;
        this.applySpeciesStateDefaults();
        if (!this.settings.previewMode && !this.settings.applyToLive) {
          this.settings.previewMode = true;
        }
        this.syncUI();
        this.emit();
      });
    }

    // Stop pointer events bubbling into Phaser canvas
    anchor.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.toggleBtn.addEventListener('click', () => {
      this.open = !this.open;
      this.drawer.classList.toggle('open', this.open);
      this.toggleBtn.textContent = this.open ? 'Hide Lab' : 'Physics Lab';
    });

    anchor.querySelector('[data-action="close"]')!.addEventListener('click', () => {
      this.open = false;
      this.drawer.classList.remove('open');
      this.toggleBtn.textContent = 'Physics Lab';
    });

    this.modePreviewBtn.addEventListener('click', () => {
      this.settings.previewMode = !this.settings.previewMode;
      if (this.settings.previewMode) this.settings.applyToLive = false;
      this.syncUI();
      this.emit();
    });

    this.modeLiveBtn.addEventListener('click', () => {
      this.settings.applyToLive = !this.settings.applyToLive;
      if (this.settings.applyToLive) this.settings.previewMode = false;
      this.syncUI();
      this.emit();
    });

    this.speciesSelect.addEventListener('change', () => {
      this.settings.speciesId = this.speciesSelect.value as FishSpeciesId;
      this.applySpeciesStateDefaults();
      this.syncUI();
      this.emit();
    });

    this.nibbleBtn.addEventListener('click', () => {
      if (!this.settings.previewMode && !this.settings.applyToLive) {
        this.settings.previewMode = true;
      }
      this.settings.state = 'INSPECT';
      this.syncUI();
      this.emit();
      this.callbacks.onTriggerNibble();
    });

    this.waveSpeedInput.addEventListener('input', () => {
      this.settings.waveSpeed = Number(this.waveSpeedInput.value);
      this.syncUI();
      this.emit();
    });

    this.waveAmpInput.addEventListener('input', () => {
      this.settings.waveAmp = Number(this.waveAmpInput.value);
      this.syncUI();
      this.emit();
    });

    this.segmentsInput.addEventListener('input', () => {
      this.settings.segments = Number(this.segmentsInput.value);
      this.syncUI();
      this.emit();
    });

    this.spineCheck.addEventListener('change', () => {
      this.settings.showSpine = this.spineCheck.checked;
      this.emit();
    });

    this.resetBtn.addEventListener('click', () => {
      this.applySpeciesStateDefaults();
      this.syncUI();
      this.emit();
    });

    this.turnSelect.addEventListener('change', () => {
      this.settings.turnMode = this.turnSelect.value as TurnMode;
      this.emit();
    });

    this.forceTurnBtn.addEventListener('click', () => {
      this.callbacks.onForceTurn();
    });

    this.syncUI();
    container.appendChild(anchor);
  }

  getSettings(): LabSettings {
    return { ...this.settings };
  }

  private applySpeciesStateDefaults(): void {
    const p = FISH_SPECIES_MAP[this.settings.speciesId].physics;
    this.settings.segments = p.segments;
    switch (this.settings.state) {
      case 'CRUISE':
        this.settings.waveSpeed = p.cruiseWaveSpeed;
        this.settings.waveAmp = p.cruiseWaveAmp;
        break;
      case 'INSPECT':
        this.settings.waveSpeed = p.inspectWaveSpeed;
        this.settings.waveAmp = p.inspectWaveAmp;
        break;
      case 'HOOKED_SURGE':
        this.settings.waveSpeed = p.surgeWaveSpeed;
        this.settings.waveAmp = p.surgeWaveAmp;
        break;
      case 'TIRED':
        this.settings.waveSpeed = p.tiredWaveSpeed;
        this.settings.waveAmp = p.tiredWaveAmp;
        break;
    }
  }

  private syncUI(): void {
    this.modePreviewBtn.classList.toggle('active', this.settings.previewMode);
    this.modeLiveBtn.classList.toggle('active', this.settings.applyToLive);
    this.speciesSelect.value = this.settings.speciesId;

    for (const [st, btn] of this.stateButtons.entries()) {
      btn.classList.toggle('active', this.settings.state === st);
    }

    this.waveSpeedInput.value = String(this.settings.waveSpeed);
    this.waveSpeedVal.textContent = this.settings.waveSpeed.toFixed(1);

    this.waveAmpInput.value = String(this.settings.waveAmp);
    this.waveAmpVal.textContent = this.settings.waveAmp.toFixed(1);

    this.segmentsInput.value = String(this.settings.segments);
    this.segmentsVal.textContent = `${Math.round(this.settings.segments)}`;

    this.spineCheck.checked = this.settings.showSpine;
    this.turnSelect.value = this.settings.turnMode;
    this.nibbleBtn.style.opacity = this.settings.state === 'INSPECT' ? '1' : '0.7';
  }

  private emit(): void {
    this.callbacks.onChange({ ...this.settings });
  }
}
