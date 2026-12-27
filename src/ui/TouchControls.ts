import type { FishingState } from '../systems/FishingLoop';

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

export interface TouchControlsCallbacks {
  onStickChange: (x: number, y: number) => void;
  onCastDown: () => void;
  onCastUp: () => void;
  onReelDown: () => void;
  onReelUp: () => void;
  onTwitch: () => void;
  onToggleVessel: () => void;
}

const STICK_MAX_RADIUS = 44;
const STICK_DEADZONE = 0.12;

export class TouchControls {
  public readonly enabled: boolean;

  private readonly root: HTMLDivElement;
  private readonly stickZone: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private readonly castBtn: HTMLButtonElement;
  private readonly reelBtn: HTMLButtonElement;
  private readonly twitchBtn: HTMLButtonElement;
  private readonly vesselBtn: HTMLButtonElement;
  private readonly callbacks: TouchControlsCallbacks;

  private stickPointerId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private castPointerId: number | null = null;
  private reelPointerId: number | null = null;

  constructor(container: HTMLElement, callbacks: TouchControlsCallbacks) {
    this.callbacks = callbacks;
    this.enabled = isTouchDevice();

    this.root = document.createElement('div');
    this.root.className = this.enabled ? 'touch-controls enabled' : 'touch-controls';
    this.root.innerHTML = `
      <div class="touch-stick-zone" aria-label="Movement thumbstick">
        <div class="touch-stick-base">
          <div class="touch-stick-knob"></div>
        </div>
      </div>
      <div class="touch-actions">
        <button type="button" class="touch-btn touch-btn-vessel" data-action="vessel" style="display:none;">BOARD</button>
        <button type="button" class="touch-btn touch-btn-twitch" data-action="twitch">TWITCH</button>
        <div class="touch-actions-row">
          <button type="button" class="touch-btn touch-btn-reel" data-action="reel">REEL</button>
          <button type="button" class="touch-btn touch-btn-cast" data-action="cast">CAST</button>
        </div>
      </div>
    `;

    this.stickZone = this.root.querySelector('.touch-stick-zone')!;
    this.stickKnob = this.root.querySelector('.touch-stick-knob')!;
    this.castBtn = this.root.querySelector('.touch-btn-cast')!;
    this.reelBtn = this.root.querySelector('.touch-btn-reel')!;
    this.twitchBtn = this.root.querySelector('.touch-btn-twitch')!;
    this.vesselBtn = this.root.querySelector('.touch-btn-vessel')!;

    this.bindEvents();
    container.appendChild(this.root);
  }

  private bindEvents(): void {
    // Prevent touch scrolling/zooming or bubbling to canvas everywhere in overlay
    const stopAndPrevent = (e: Event) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };

    // Virtual thumbstick (tracks dedicated pointerId for smooth multi-touch)
    this.stickZone.addEventListener('pointerdown', (e) => {
      stopAndPrevent(e);
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      this.stickZone.setPointerCapture(e.pointerId);
      const rect = this.stickZone.getBoundingClientRect();
      this.stickOriginX = rect.left + rect.width * 0.5;
      this.stickOriginY = rect.top + rect.height * 0.5;
      this.updateStick(e.clientX, e.clientY);
    });

    this.stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      stopAndPrevent(e);
      this.updateStick(e.clientX, e.clientY);
    });

    const releaseStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      stopAndPrevent(e);
      this.stickPointerId = null;
      this.stickKnob.style.transform = 'translate(0px, 0px)';
      this.stickZone.classList.remove('active');
      this.callbacks.onStickChange(0, 0);
    };
    this.stickZone.addEventListener('pointerup', releaseStick);
    this.stickZone.addEventListener('pointercancel', releaseStick);

    // CAST button (hold to charge, release to cast; also sets hook on BITE)
    this.castBtn.addEventListener('pointerdown', (e) => {
      stopAndPrevent(e);
      if (this.castPointerId !== null) return;
      this.castPointerId = e.pointerId;
      this.castBtn.setPointerCapture(e.pointerId);
      this.castBtn.classList.add('pressed');
      this.callbacks.onCastDown();
    });
    const releaseCast = (e: PointerEvent) => {
      if (e.pointerId !== this.castPointerId) return;
      stopAndPrevent(e);
      this.castPointerId = null;
      this.castBtn.classList.remove('pressed');
      this.callbacks.onCastUp();
    };
    this.castBtn.addEventListener('pointerup', releaseCast);
    this.castBtn.addEventListener('pointercancel', releaseCast);

    // REEL button (hold during retrieve/fight; sets hook on BITE; never starts charge in IDLE)
    this.reelBtn.addEventListener('pointerdown', (e) => {
      stopAndPrevent(e);
      if (this.reelPointerId !== null) return;
      this.reelPointerId = e.pointerId;
      this.reelBtn.setPointerCapture(e.pointerId);
      this.reelBtn.classList.add('pressed');
      this.callbacks.onReelDown();
    });
    const releaseReel = (e: PointerEvent) => {
      if (e.pointerId !== this.reelPointerId) return;
      stopAndPrevent(e);
      this.reelPointerId = null;
      this.reelBtn.classList.remove('pressed');
      this.callbacks.onReelUp();
    };
    this.reelBtn.addEventListener('pointerup', releaseReel);
    this.reelBtn.addEventListener('pointercancel', releaseReel);

    // TWITCH button (tap during retrieve to dart lure)
    this.twitchBtn.addEventListener('pointerdown', (e) => {
      stopAndPrevent(e);
      this.twitchBtn.classList.add('pressed');
      this.callbacks.onTwitch();
    });
    const releaseTwitch = (e: PointerEvent) => {
      stopAndPrevent(e);
      this.twitchBtn.classList.remove('pressed');
    };
    this.twitchBtn.addEventListener('pointerup', releaseTwitch);
    this.twitchBtn.addEventListener('pointercancel', releaseTwitch);

    // Contextual BOARD / DOCK vessel button
    this.vesselBtn.addEventListener('pointerdown', (e) => {
      stopAndPrevent(e);
      this.vesselBtn.classList.add('pressed');
      this.callbacks.onToggleVessel();
    });
    const releaseVessel = (e: PointerEvent) => {
      stopAndPrevent(e);
      this.vesselBtn.classList.remove('pressed');
    };
    this.vesselBtn.addEventListener('pointerup', releaseVessel);
    this.vesselBtn.addEventListener('pointercancel', releaseVessel);
  }

  private updateStick(clientX: number, clientY: number): void {
    const dx = clientX - this.stickOriginX;
    const dy = clientY - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(STICK_MAX_RADIUS, dist);
    const angle = Math.atan2(dy, dx);
    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;

    this.stickKnob.style.transform = `translate(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px)`;
    this.stickZone.classList.add('active');

    const normMag = clampedDist / STICK_MAX_RADIUS;
    if (normMag < STICK_DEADZONE) {
      this.callbacks.onStickChange(0, 0);
      return;
    }

    const rescaled = (normMag - STICK_DEADZONE) / (1 - STICK_DEADZONE);
    this.callbacks.onStickChange(Math.cos(angle) * rescaled, Math.sin(angle) * rescaled);
  }

  public update(
    state: FishingState,
    canBoard: boolean,
    canDock: boolean,
    vesselLabel: string,
    modalOpen: boolean
  ): void {
    if (!this.enabled) return;

    this.root.classList.toggle('modal-hidden', modalOpen);

    // Reset stick visually if modal covers controls
    if (modalOpen && this.stickPointerId !== null) {
      this.stickPointerId = null;
      this.stickKnob.style.transform = 'translate(0px, 0px)';
      this.stickZone.classList.remove('active');
      this.callbacks.onStickChange(0, 0);
    }

    // CAST button contextual state
    if (state === 'BITE') {
      this.castBtn.textContent = 'SET HOOK!';
      this.castBtn.classList.add('bite-pulse');
      this.castBtn.classList.remove('dimmed', 'charging');
    } else if (state === 'CHARGING') {
      this.castBtn.textContent = 'RELEASE';
      this.castBtn.classList.add('charging');
      this.castBtn.classList.remove('bite-pulse', 'dimmed');
    } else if (state === 'WAITING') {
      this.castBtn.textContent = 'REEL IN';
      this.castBtn.classList.remove('bite-pulse', 'charging', 'dimmed');
    } else if (state === 'RETRIEVING' || state === 'FIGHTING') {
      this.castBtn.textContent = 'CAST';
      this.castBtn.classList.add('dimmed');
      this.castBtn.classList.remove('bite-pulse', 'charging');
    } else {
      this.castBtn.textContent = 'CAST';
      this.castBtn.classList.remove('bite-pulse', 'charging', 'dimmed');
    }

    // REEL button highlight
    const reelActive = state === 'RETRIEVING' || state === 'FIGHTING' || state === 'BITE';
    this.reelBtn.classList.toggle('highlight', reelActive);
    this.reelBtn.classList.toggle('dimmed', !reelActive);

    // TWITCH button highlight
    const twitchActive = state === 'RETRIEVING';
    this.twitchBtn.classList.toggle('highlight', twitchActive);
    this.twitchBtn.classList.toggle('dimmed', !twitchActive);

    // Contextual vessel BOARD / DOCK button
    if (state === 'IDLE' && (canBoard || canDock)) {
      this.vesselBtn.style.display = 'inline-flex';
      this.vesselBtn.textContent = canBoard ? `BOARD ${vesselLabel.toUpperCase()}` : 'DOCK';
    } else {
      this.vesselBtn.style.display = 'none';
    }
  }
}
