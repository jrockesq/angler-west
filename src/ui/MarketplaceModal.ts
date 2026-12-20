import type { BaitId } from '../data/fishData';
import {
  BAIT_ITEMS,
  GEAR_TIERS,
  SELLER_REPLIES,
  VESSEL_ITEMS,
  type GearTierId,
  type MarketplaceMeta,
  type VesselId,
} from '../data/gearData';

type MarketCategory = 'all' | 'gear' | 'lures' | 'boats';

export interface MarketplaceCallbacks {
  onBuyGear: (gearId: GearTierId) => void;
  onBuyOrEquipBait: (baitId: BaitId) => void;
  onBuyOrEquipVessel: (vesselId: VesselId) => void;
}

export interface MarketplaceState {
  cash: number;
  ownedGear: Set<GearTierId>;
  ownedBaits: Set<BaitId>;
  activeBait: BaitId;
  ownedVessels: Set<VesselId>;
  activeVessel: VesselId;
}

interface UnifiedListing {
  uid: string;
  category: Exclude<MarketCategory, 'all'>;
  name: string;
  cost: number;
  badgeText: string;
  description: string;
  market: MarketplaceMeta;
  owned: boolean;
  equipped: boolean;
  canAfford: boolean;
  onPrimaryAction: () => void;
  primaryLabel: string;
}

/**
 * Satirical local classifieds overlay ("Hookbook Marketplace").
 * Features deadpan seller profiles, star ratings, distance tags, condition badges,
 * a working "Is this still available?" joke reply cycler, and real Buy/Equip buttons.
 */
export class MarketplaceModal {
  private readonly backdrop: HTMLDivElement;
  private readonly cashEl: HTMLSpanElement;
  private readonly gridEl: HTMLDivElement;
  private readonly tabButtons: Map<MarketCategory, HTMLButtonElement> = new Map();
  private readonly replyIndices = new Map<string, number>();

  private activeCategory: MarketCategory = 'all';
  private lastState: MarketplaceState | null = null;
  private readonly callbacks: MarketplaceCallbacks;
  private _isOpen = false;

  constructor(container: HTMLElement, callbacks: MarketplaceCallbacks) {
    this.callbacks = callbacks;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'market-backdrop';
    this.backdrop.innerHTML = `
      <div class="market-modal" role="dialog" aria-modal="true" aria-label="Hookbook Marketplace">
        <div class="market-header">
          <div class="market-brand-block">
            <div class="market-title-row">
              <span class="market-logo">h</span>
              <div>
                <div class="market-title">Hookbook Marketplace</div>
                <div class="market-subtitle">Pine Creek · Within 25 mi · Local pickup only</div>
              </div>
            </div>
          </div>
          <div class="market-header-right">
            <span class="market-cash-pill">Cash: $<span data-field="cash">0</span></span>
            <button type="button" class="aw-btn market-close-btn" data-action="close">✕ Close</button>
          </div>
        </div>

        <div class="market-tabs">
          <button type="button" class="market-tab active" data-cat="all">Today's Picks</button>
          <button type="button" class="market-tab" data-cat="gear">Rods & Gear</button>
          <button type="button" class="market-tab" data-cat="lures">Lures & Bait</button>
          <button type="button" class="market-tab" data-cat="boats">Boats</button>
        </div>

        <div class="market-grid" data-field="grid"></div>
      </div>
    `;

    this.cashEl = this.backdrop.querySelector('[data-field="cash"]')!;
    this.gridEl = this.backdrop.querySelector('[data-field="grid"]')!;

    this.backdrop.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (e.target === this.backdrop) {
        this.hide();
      }
    });

    this.backdrop.querySelector('[data-action="close"]')!.addEventListener('click', () => {
      this.hide();
    });

    const cats: MarketCategory[] = ['all', 'gear', 'lures', 'boats'];
    for (const cat of cats) {
      const btn = this.backdrop.querySelector(`[data-cat="${cat}"]`) as HTMLButtonElement;
      this.tabButtons.set(cat, btn);
      btn.addEventListener('click', () => {
        this.activeCategory = cat;
        for (const [k, b] of this.tabButtons.entries()) {
          b.classList.toggle('active', k === cat);
        }
        this.renderGrid();
      });
    }

    container.appendChild(this.backdrop);
  }

  get isOpen(): boolean {
    return this._isOpen;
  }

  public toggle(): void {
    if (this._isOpen) this.hide();
    else this.show();
  }

  public show(): void {
    this._isOpen = true;
    this.backdrop.classList.add('visible');
    this.renderGrid();
  }

  public hide(): void {
    this._isOpen = false;
    this.backdrop.classList.remove('visible');
  }

  public update(state: MarketplaceState): void {
    this.lastState = state;
    this.cashEl.textContent = `${state.cash}`;
    if (this._isOpen) {
      this.renderGrid();
    }
  }

  private buildListings(s: MarketplaceState): UnifiedListing[] {
    const items: UnifiedListing[] = [];

    for (const tier of GEAR_TIERS) {
      const owned = s.ownedGear.has(tier.id);
      items.push({
        uid: `gear_${tier.id}`,
        category: 'gear',
        name: tier.name,
        cost: tier.cost,
        badgeText: tier.badgeText,
        description: tier.description,
        market: tier.market,
        owned,
        equipped: owned,
        canAfford: s.cash >= tier.cost,
        primaryLabel: owned ? 'Owned' : `Buy $${tier.cost}`,
        onPrimaryAction: () => this.callbacks.onBuyGear(tier.id),
      });
    }

    for (const bait of BAIT_ITEMS) {
      const owned = s.ownedBaits.has(bait.id);
      const equipped = s.activeBait === bait.id;
      items.push({
        uid: `bait_${bait.id}`,
        category: 'lures',
        name: bait.name,
        cost: bait.cost,
        badgeText: bait.badgeText,
        description: bait.description,
        market: bait.market,
        owned,
        equipped,
        canAfford: s.cash >= bait.cost,
        primaryLabel: equipped ? 'Equipped' : owned ? 'Equip' : `Buy $${bait.cost}`,
        onPrimaryAction: () => this.callbacks.onBuyOrEquipBait(bait.id),
      });
    }

    for (const vessel of VESSEL_ITEMS) {
      const owned = s.ownedVessels.has(vessel.id);
      const equipped = s.activeVessel === vessel.id;
      items.push({
        uid: `vessel_${vessel.id}`,
        category: 'boats',
        name: vessel.name,
        cost: vessel.cost,
        badgeText: vessel.shortLabel,
        description: vessel.description,
        market: vessel.market,
        owned,
        equipped,
        canAfford: s.cash >= vessel.cost,
        primaryLabel: equipped ? 'Active Boat' : owned ? 'Launch' : `Buy $${vessel.cost}`,
        onPrimaryAction: () => this.callbacks.onBuyOrEquipVessel(vessel.id),
      });
    }

    return this.activeCategory === 'all'
      ? items
      : items.filter((item) => item.category === this.activeCategory);
  }

  private renderGrid(): void {
    if (!this.lastState) return;
    const listings = this.buildListings(this.lastState);
    this.gridEl.innerHTML = '';

    for (const item of listings) {
      const card = document.createElement('article');
      card.className = `market-card${item.equipped ? ' equipped' : ''}`;

      const replyIdx = this.replyIndices.get(item.uid);
      const replyText = replyIdx !== undefined ? SELLER_REPLIES[replyIdx] : '';

      const actionDisabled = item.equipped || (!item.owned && !item.canAfford);
      const priceLabel = item.cost === 0 ? 'FREE' : `$${item.cost}`;

      card.innerHTML = `
        <div class="market-thumb" style="background: linear-gradient(145deg, ${item.market.accentHex} 0%, #18232c 100%);">
          <span class="market-emoji" aria-hidden="true">${item.market.icon}</span>
          <span class="market-condition">${item.market.condition}</span>
          <span class="market-price">${priceLabel}</span>
        </div>
        <div class="market-card-body">
          <div class="market-item-title">${item.name}</div>
          <div class="market-seller-row">
            <span class="market-seller">${item.market.seller}</span>
            <span class="market-rating">★ ${item.market.rating} (${item.market.reviews})</span>
          </div>
          <div class="market-distance">${item.market.distance}</div>
          <p class="market-blurb">"${item.market.blurb}"</p>
          <div class="market-spec">${item.description}</div>
          <div class="market-reply" style="display:${replyText ? 'block' : 'none'};">
            <strong>${item.market.seller}:</strong> ${replyText}
          </div>
          <div class="market-actions">
            <button type="button" class="market-ask-btn" data-action="ask">Is this still available?</button>
            <button
              type="button"
              class="aw-btn ${item.equipped ? 'market-owned-btn' : item.owned ? '' : 'aw-btn-gold'}"
              data-action="buy"
              ${actionDisabled ? 'disabled' : ''}
            >
              ${item.primaryLabel}
            </button>
          </div>
        </div>
      `;

      const replyEl = card.querySelector('.market-reply') as HTMLDivElement;
      card.querySelector('[data-action="ask"]')!.addEventListener('click', (e) => {
        e.stopPropagation();
        const prev = this.replyIndices.get(item.uid);
        const next = prev === undefined ? Math.floor(Math.random() * SELLER_REPLIES.length) : (prev + 1) % SELLER_REPLIES.length;
        this.replyIndices.set(item.uid, next);
        replyEl.innerHTML = `<strong>${item.market.seller}:</strong> ${SELLER_REPLIES[next]}`;
        replyEl.style.display = 'block';
      });

      const buyBtn = card.querySelector('[data-action="buy"]') as HTMLButtonElement;
      if (!actionDisabled) {
        buyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          item.onPrimaryAction();
        });
      }

      this.gridEl.appendChild(card);
    }
  }
}
