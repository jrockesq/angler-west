import type { BaitId } from '../data/fishData';
import {
  BAIT_ITEMS,
  GEAR_TIERS,
  type GearConfig,
  type GearTierId,
} from '../data/gearData';
import type { FishingHudSnapshot } from '../systems/FishingLoop';

export interface ShopHudCallbacks {
  onBuyGear: (gearId: GearTierId) => void;
  onBuyOrEquipBait: (baitId: BaitId) => void;
  onSellLivewell: () => void;
  onToggleMute: () => boolean;
  onToggleCamMode: () => void;
}

export class ShopHud {
  private readonly cashEl: HTMLSpanElement;
  private readonly vesselEl: HTMLSpanElement;
  private readonly depthPill: HTMLSpanElement;
  private readonly livewellSellBtn: HTMLButtonElement;
  private readonly shopToggleBtn: HTMLButtonElement;
  private readonly camToggleBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly shopPanel: HTMLDivElement;
  private readonly gearList: HTMLDivElement;
  private readonly baitList: HTMLDivElement;

  private readonly lureTelemetry: HTMLDivElement;
  private readonly chaseCallout: HTMLDivElement;
  private readonly hookSetFlash: HTMLDivElement;

  private readonly fightHud: HTMLDivElement;
  private readonly fightSpeciesEl: HTMLDivElement;
  private readonly fightStatusEl: HTMLSpanElement;
  private readonly tensionFill: HTMLDivElement;
  private readonly tensionPct: HTMLSpanElement;
  private readonly tensionSafeTick: HTMLDivElement;
  private readonly tensionWarnTick: HTMLDivElement;
  private readonly staminaFill: HTMLDivElement;
  private readonly staminaPct: HTMLSpanElement;

  private readonly chargeWrap: HTMLDivElement;
  private readonly chargeFill: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;

  private readonly callbacks: ShopHudCallbacks;
  private toastTimer: number | null = null;
  private shopOpen = false;

  constructor(container: HTMLElement, callbacks: ShopHudCallbacks) {
    this.callbacks = callbacks;

    // Minimal top-left HUD: Angler West | $ Cash | Vessel | Bait Shop | Audio Mute
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';
    topLeft.innerHTML = `
      <div class="hud-strip">
        <span class="hud-brand">Angler West</span>
        <span class="hud-pill hud-cash">$<span data-field="cash">0</span></span>
        <span class="hud-pill hud-gear" data-field="vessel">On Foot</span>
        <button type="button" class="aw-btn aw-btn-emerald" data-action="sell-livewell" style="display:none;padding:4px 9px;">Sell Livewell</button>
        <button type="button" class="aw-btn aw-btn-gold" data-action="shop-toggle" style="padding:4px 10px;">Bait Shop</button>
        <button type="button" class="aw-btn cam-pill" data-action="cam-toggle" style="padding:4px 9px;" title="Toggle Retrieve Camera [V]">Sega Lure Cam [V]</button>
        <button type="button" class="aw-btn" data-action="mute" style="padding:4px 8px;" title="Toggle Audio">🔊</button>
      </div>
      <div class="shop-panel">
        <div class="shop-header">
          <span class="shop-title">Bait & Tackle Shop</span>
          <button type="button" class="aw-btn" data-action="shop-close" style="padding:3px 7px;">✕</button>
        </div>
        <div class="shop-section-label">Rods & Reels</div>
        <div data-field="gear-list" class="shop-list"></div>
        <div class="shop-section-label">Baits</div>
        <div data-field="bait-list" class="shop-list"></div>
      </div>
    `;
    topLeft.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.cashEl = topLeft.querySelector('[data-field="cash"]')!;
    this.vesselEl = topLeft.querySelector('[data-field="vessel"]')!;
    this.livewellSellBtn = topLeft.querySelector('[data-action="sell-livewell"]')!;
    this.shopToggleBtn = topLeft.querySelector('[data-action="shop-toggle"]')!;
    this.camToggleBtn = topLeft.querySelector('[data-action="cam-toggle"]')!;
    this.muteBtn = topLeft.querySelector('[data-action="mute"]')!;
    this.shopPanel = topLeft.querySelector('.shop-panel')!;
    this.gearList = topLeft.querySelector('[data-field="gear-list"]')!;
    this.baitList = topLeft.querySelector('[data-field="bait-list"]')!;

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
    this.camToggleBtn.addEventListener('click', () => {
      this.callbacks.onToggleCamMode();
    });

    // Underwater live lure depth & action telemetry + chase badge & HOOK SET! flash
    this.lureTelemetry = document.createElement('div');
    this.lureTelemetry.className = 'lure-telemetry';
    this.lureTelemetry.textContent = 'LURE DEPTH: 0.0 ft • SINKING';

    this.chaseCallout = document.createElement('div');
    this.chaseCallout.className = 'chase-callout';
    this.chaseCallout.textContent = 'FISH FOLLOWING!';

    this.hookSetFlash = document.createElement('div');
    this.hookSetFlash.className = 'hookset-flash';
    this.hookSetFlash.textContent = 'HOOK SET! [SPACE]';

    // Top-right lightweight depth readout (visible on kayak)
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right';
    topRight.innerHTML = `<span class="hud-pill depth-pill" style="display:none;">-- ft</span>`;
    this.depthPill = topRight.querySelector('.depth-pill')!;

    // Center-top Fight HUD
    this.fightHud = document.createElement('div');
    this.fightHud.className = 'fight-hud';
    this.fightHud.innerHTML = `
      <div class="fight-hud-top">
        <div class="fight-species" data-field="species">Mystery Fish</div>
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

    // Bottom cast charge meter + toast + contextual prompt
    const bottom = document.createElement('div');
    bottom.className = 'hud-bottom';
    bottom.innerHTML = `
      <div class="toast-banner"></div>
      <div class="charge-wrap">
        <div class="charge-label">Cast Power</div>
        <div class="meter-track charge-track">
          <div class="meter-fill charge-fill"></div>
        </div>
      </div>
      <div class="control-prompt">[WASD] Walk • [Space] Hold to Cast</div>
    `;
    this.chargeWrap = bottom.querySelector('.charge-wrap')!;
    this.chargeFill = bottom.querySelector('.charge-fill')!;
    this.toastEl = bottom.querySelector('.toast-banner')!;
    this.promptEl = bottom.querySelector('.control-prompt')!;

    container.appendChild(topLeft);
    container.appendChild(topRight);
    container.appendChild(this.lureTelemetry);
    container.appendChild(this.chaseCallout);
    container.appendChild(this.hookSetFlash);
    container.appendChild(this.fightHud);
    container.appendChild(bottom);
  }

  public isShopOpen(): boolean {
    return this.shopOpen;
  }

  public updateEconomy(
    cash: number,
    vesselLabel: string,
    ownedGear: Set<GearTierId>,
    ownedBaits: Set<BaitId>,
    activeBait: BaitId,
    livewellCount: number,
    livewellValue: number
  ): void {
    this.cashEl.textContent = `${cash}`;
    this.vesselEl.textContent = vesselLabel;

    if (livewellCount > 0) {
      this.livewellSellBtn.style.display = 'inline-flex';
      this.livewellSellBtn.textContent = `Sell ${livewellCount} (+$${livewellValue})`;
    } else {
      this.livewellSellBtn.style.display = 'none';
    }

    // Rods & Reels
    this.gearList.innerHTML = '';
    for (const tier of GEAR_TIERS) {
      const isOwned = ownedGear.has(tier.id);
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
              ? `<span class="shop-owned-tag">✓ Owned</span>`
              : `<button type="button" class="aw-btn aw-btn-gold" ${canAfford ? '' : 'disabled'} style="width:100%;padding:5px 8px;">Buy — $${tier.cost}</button>`
          }
        </div>
      `;
      if (!isOwned) {
        item.querySelector('button')?.addEventListener('click', () => {
          this.callbacks.onBuyGear(tier.id);
        });
      }
      this.gearList.appendChild(item);
    }

    // Baits
    this.baitList.innerHTML = '';
    for (const bait of BAIT_ITEMS) {
      const isOwned = ownedBaits.has(bait.id);
      const isEquipped = activeBait === bait.id;
      const canAfford = cash >= bait.cost;
      const item = document.createElement('div');
      item.className = `shop-item${isEquipped ? ' owned' : ''}`;
      item.innerHTML = `
        <div class="shop-item-row">
          <span class="shop-item-name">${bait.name}</span>
          <span class="shop-item-badge">${bait.badgeText}</span>
        </div>
        <div class="shop-item-desc">${bait.description}</div>
        <div class="shop-item-row" style="margin-top:3px;">
          ${
            isEquipped
              ? `<span class="shop-owned-tag">✓ Equipped</span>`
              : isOwned
                ? `<button type="button" class="aw-btn" style="width:100%;padding:5px 8px;">Equip</button>`
                : `<button type="button" class="aw-btn aw-btn-gold" ${canAfford ? '' : 'disabled'} style="width:100%;padding:5px 8px;">Buy — $${bait.cost}</button>`
          }
        </div>
      `;
      if (!isEquipped) {
        item.querySelector('button')?.addEventListener('click', () => {
          this.callbacks.onBuyOrEquipBait(bait.id);
        });
      }
      this.baitList.appendChild(item);
    }
  }

  public updateDepthReadout(visible: boolean, depthFt: number, zoneLabel: string): void {
    this.depthPill.style.display = visible ? 'inline-flex' : 'none';
    if (visible) {
      this.depthPill.textContent = `${zoneLabel} • ${Math.round(depthFt)} ft`;
    }
  }

  public updateFishingHud(snap: FishingHudSnapshot, gear: GearConfig): void {
    // Retrieve camera mode pill label
    this.camToggleBtn.textContent =
      snap.camMode === 'SEGA_LURE' ? 'Sega Lure Cam [V]' : 'Surface Cam [V]';
    this.camToggleBtn.classList.toggle('active', snap.camMode === 'SEGA_LURE');

    // Live underwater crankbait depth & action readout
    const showLure = snap.state === 'RETRIEVING' && snap.camMode === 'SEGA_LURE';
    this.lureTelemetry.classList.toggle('visible', showLure);
    if (showLure) {
      this.lureTelemetry.textContent = `LURE DEPTH: ${snap.lureDepthFt.toFixed(1)} ft • ${snap.lureAction}`;
    }

    // Underwater chase callout
    const showChase =
      snap.state === 'RETRIEVING' &&
      (snap.chaseStatus === 'CURIOUS' || snap.chaseStatus === 'FOLLOW' || snap.chaseStatus === 'STRIKE');
    this.chaseCallout.classList.toggle('visible', showChase);
    if (showChase) {
      this.chaseCallout.textContent =
        snap.chaseStatus === 'STRIKE'
          ? 'STRIKING!'
          : snap.chaseStatus === 'FOLLOW'
            ? 'FISH FOLLOWING — [W] TWITCH!'
            : 'SHADOW IN THE HAZE...';
      this.chaseCallout.classList.toggle('follow', snap.chaseStatus === 'FOLLOW' || snap.chaseStatus === 'STRIKE');
    }

    // Punchy arcade HOOK SET! flash on strike
    this.hookSetFlash.classList.toggle('visible', snap.state === 'BITE');

    // Cast charge bar
    const charging = snap.state === 'CHARGING';
    this.chargeWrap.classList.toggle('visible', charging);
    if (charging) {
      this.chargeFill.style.width = `${Math.round(snap.chargePower * 100)}%`;
    }

    // Fight HUD
    const fighting = snap.state === 'FIGHTING';
    this.fightHud.classList.toggle('visible', fighting);
    if (!fighting) return;

    this.fightSpeciesEl.textContent = snap.speciesName;
    this.fightStatusEl.classList.remove('surge', 'tired');

    if (snap.isSurging) {
      const steerHint = snap.fishLateralDir > 0 ? 'HOLD A!' : snap.fishLateralDir < 0 ? 'HOLD D!' : 'RELEASE!';
      this.fightStatusEl.textContent = `SURGE! ${steerHint}`;
      this.fightStatusEl.classList.add('surge');
    } else if (snap.staminaPct < 26) {
      this.fightStatusEl.textContent = 'TIRED — REEL IN!';
      this.fightStatusEl.classList.add('tired');
    } else {
      this.fightStatusEl.textContent = 'HOLD SPACE TO REEL';
    }

    const clampedT = Math.max(0, Math.min(100, snap.tension));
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

    const clampedS = Math.max(0, Math.min(100, snap.staminaPct));
    this.staminaFill.style.width = `${clampedS}%`;
    this.staminaPct.textContent = `${Math.round(clampedS)}%`;
  }

  public setPrompt(text: string): void {
    this.promptEl.textContent = text;
  }

  public showToast(message: string, alert = false, durationMs = 2600): void {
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
