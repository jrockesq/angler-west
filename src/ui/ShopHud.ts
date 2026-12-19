import { GEAR_TIERS, type GearConfig, type GearTierId } from '../data/gearData';

export interface ShopHudCallbacks {
  onBuyGear: (gearId: GearTierId) => void;
  onSellLivewell: () => void;
  onToggleMute: () => boolean;
}

export class ShopHud {
  private readonly cashEl: HTMLSpanElement;
  private readonly gearEl: HTMLSpanElement;
  private readonly livewellSellBtn: HTMLButtonElement;
  private readonly shopToggleBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly shopPanel: HTMLDivElement;
  private readonly shopList: HTMLDivElement;

  private readonly fightHud: HTMLDivElement;
  private readonly fightSpeciesEl: HTMLDivElement;
  private readonly fightStatusEl: HTMLSpanElement;
  private readonly tensionFill: HTMLDivElement;
  private readonly tensionPct: HTMLSpanElement;
  private readonly tensionSafeTick: HTMLDivElement;
  private readonly tensionWarnTick: HTMLDivElement;
  private readonly staminaFill: HTMLDivElement;
  private readonly staminaPct: HTMLSpanElement;

  private readonly toastEl: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;

  private readonly callbacks: ShopHudCallbacks;
  private toastTimer: number | null = null;
  private shopOpen = false;

  constructor(container: HTMLElement, callbacks: ShopHudCallbacks) {
    this.callbacks = callbacks;

    // Top-left HUD + Bait Shop popover
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';
    topLeft.innerHTML = `
      <div class="hud-strip">
        <span class="hud-brand">Angler West</span>
        <span class="hud-pill hud-cash">$<span data-field="cash">0</span></span>
        <span class="hud-pill hud-gear" data-field="gear">Cane Pole</span>
        <button type="button" class="aw-btn aw-btn-emerald" data-action="sell-livewell" style="display:none;padding:4px 9px;">Sell Livewell</button>
        <button type="button" class="aw-btn aw-btn-gold" data-action="shop-toggle" style="padding:4px 10px;">Bait Shop</button>
        <button type="button" class="aw-btn" data-action="mute" style="padding:4px 8px;" title="Toggle Audio">🔊</button>
      </div>
      <div class="shop-panel">
        <div class="shop-header">
          <span class="shop-title">Mini Bait Shop</span>
          <button type="button" class="aw-btn" data-action="shop-close" style="padding:3px 7px;">✕</button>
        </div>
        <div data-field="shop-list" style="display:flex;flex-direction:column;gap:7px;"></div>
      </div>
    `;
    topLeft.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.cashEl = topLeft.querySelector('[data-field="cash"]')!;
    this.gearEl = topLeft.querySelector('[data-field="gear"]')!;
    this.livewellSellBtn = topLeft.querySelector('[data-action="sell-livewell"]')!;
    this.shopToggleBtn = topLeft.querySelector('[data-action="shop-toggle"]')!;
    this.muteBtn = topLeft.querySelector('[data-action="mute"]')!;
    this.shopPanel = topLeft.querySelector('.shop-panel')!;
    this.shopList = topLeft.querySelector('[data-field="shop-list"]')!;

    this.shopToggleBtn.addEventListener('click', () => {
      this.shopOpen = !this.shopOpen;
      this.shopPanel.classList.toggle('open', this.shopOpen);
    });
    topLeft.querySelector('[data-action="shop-close"]')!.addEventListener('click', () => {
      this.shopOpen = false;
      this.shopPanel.classList.remove('open');
    });
    this.livewellSellBtn.addEventListener('click', () => {
      this.callbacks.onSellLivewell();
    });
    this.muteBtn.addEventListener('click', () => {
      const muted = this.callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    // Center-top Fight HUD
    this.fightHud = document.createElement('div');
    this.fightHud.className = 'fight-hud';
    this.fightHud.innerHTML = `
      <div class="fight-hud-top">
        <div class="fight-species" data-field="species">Rainbow Trout</div>
        <span class="fight-status-pill" data-field="status">REEL IN!</span>
      </div>
      <div class="meter-group">
        <div class="meter-label-row">
          <span>Line Tension</span>
          <span data-field="tension-pct">0%</span>
        </div>
        <div class="meter-track">
          <div class="meter-fill tension-safe" data-field="tension-fill"></div>
          <div class="meter-tick" data-field="tick-safe"></div>
          <div class="meter-tick" data-field="tick-warn"></div>
        </div>
      </div>
      <div class="meter-group">
        <div class="meter-label-row">
          <span>Fish Stamina</span>
          <span data-field="stamina-pct">100%</span>
        </div>
        <div class="meter-track">
          <div class="meter-fill stamina" data-field="stamina-fill"></div>
        </div>
      </div>
    `;

    this.fightSpeciesEl = this.fightHud.querySelector('[data-field="species"]')!;
    this.fightStatusEl = this.fightHud.querySelector('[data-field="status"]')!;
    this.tensionFill = this.fightHud.querySelector('[data-field="tension-fill"]')!;
    this.tensionPct = this.fightHud.querySelector('[data-field="tension-pct"]')!;
    this.tensionSafeTick = this.fightHud.querySelector('[data-field="tick-safe"]')!;
    this.tensionWarnTick = this.fightHud.querySelector('[data-field="tick-warn"]')!;
    this.staminaFill = this.fightHud.querySelector('[data-field="stamina-fill"]')!;
    this.staminaPct = this.fightHud.querySelector('[data-field="stamina-pct"]')!;

    // Bottom toast & control prompt
    const bottom = document.createElement('div');
    bottom.className = 'hud-bottom';
    bottom.innerHTML = `
      <div class="toast-banner"></div>
      <div class="control-prompt">Click water or press Space to Cast</div>
    `;
    this.toastEl = bottom.querySelector('.toast-banner')!;
    this.promptEl = bottom.querySelector('.control-prompt')!;

    container.appendChild(topLeft);
    container.appendChild(this.fightHud);
    container.appendChild(bottom);
  }

  updateEconomy(
    cash: number,
    effectiveGear: GearConfig,
    owned: Set<GearTierId>,
    livewellCount: number,
    livewellValue: number
  ): void {
    this.cashEl.textContent = `${cash}`;
    this.gearEl.textContent = effectiveGear.shortLabel;

    if (livewellCount > 0) {
      this.livewellSellBtn.style.display = 'inline-flex';
      this.livewellSellBtn.textContent = `Sell ${livewellCount} (+$${livewellValue})`;
    } else {
      this.livewellSellBtn.style.display = 'none';
    }

    this.shopList.innerHTML = '';
    for (const tier of GEAR_TIERS) {
      const isOwned = owned.has(tier.id);
      const canAfford = cash >= tier.cost;
      const item = document.createElement('div');
      item.className = `shop-item${isOwned ? ' owned' : ''}`;
      item.innerHTML = `
        <div class="shop-item-row">
          <span class="shop-item-name">${tier.name}</span>
          <span class="shop-item-badge">${tier.badgeText}</span>
        </div>
        <div class="shop-item-desc">${tier.description}</div>
        <div class="shop-item-row" style="margin-top:3px;">
          ${
            isOwned
              ? `<span class="shop-owned-tag">✓ Owned & Equipped</span>`
              : `<button type="button" class="aw-btn aw-btn-gold" ${canAfford ? '' : 'disabled'} style="width:100%;padding:5px 8px;">Buy — $${tier.cost}</button>`
          }
        </div>
      `;
      if (!isOwned) {
        const buyBtn = item.querySelector('button');
        buyBtn?.addEventListener('click', () => {
          this.callbacks.onBuyGear(tier.id);
        });
      }
      this.shopList.appendChild(item);
    }
  }

  updateFightHud(
    visible: boolean,
    speciesName: string,
    tension: number,
    staminaPct: number,
    isSurging: boolean,
    isTired: boolean,
    gear: GearConfig
  ): void {
    this.fightHud.classList.toggle('visible', visible);
    if (!visible) return;

    this.fightSpeciesEl.textContent = speciesName;
    this.fightStatusEl.classList.remove('surge', 'tired');
    if (isSurging) {
      this.fightStatusEl.textContent = 'SURGING! RELEASE!';
      this.fightStatusEl.classList.add('surge');
    } else if (isTired) {
      this.fightStatusEl.textContent = 'TIRED — LAND IT!';
      this.fightStatusEl.classList.add('tired');
    } else {
      this.fightStatusEl.textContent = 'HOLD TO REEL!';
    }

    const clampedT = Math.max(0, Math.min(100, tension));
    this.tensionFill.style.width = `${clampedT}%`;
    this.tensionPct.textContent = `${Math.round(clampedT)}%`;
    this.tensionFill.classList.remove('tension-safe', 'tension-warn', 'tension-danger');
    if (clampedT >= gear.warnThreshold) {
      this.tensionFill.classList.add('tension-danger');
    } else if (clampedT >= gear.safeThreshold) {
      this.tensionFill.classList.add('tension-warn');
    } else {
      this.tensionFill.classList.add('tension-safe');
    }

    this.tensionSafeTick.style.left = `${gear.safeThreshold}%`;
    this.tensionWarnTick.style.left = `${gear.warnThreshold}%`;

    const clampedS = Math.max(0, Math.min(100, staminaPct));
    this.staminaFill.style.width = `${clampedS}%`;
    this.staminaPct.textContent = `${Math.round(clampedS)}%`;
  }

  setPrompt(text: string): void {
    this.promptEl.textContent = text;
  }

  showToast(message: string, alert = false, durationMs = 2600): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.toggle('alert', alert);
    this.toastEl.classList.add('visible');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('visible');
      this.toastTimer = null;
    }, durationMs);
  }
}
