import type { CaughtFishRecord } from '../data/fishData';

export class TrophyCard {
  private readonly backdrop: HTMLDivElement;
  private readonly portraitImg: HTMLImageElement;
  private readonly recordBadge: HTMLSpanElement;
  private readonly speciesEl: HTMLDivElement;
  private readonly metaEl: HTMLDivElement;
  private readonly weightEl: HTMLDivElement;
  private readonly lengthEl: HTMLDivElement;
  private readonly valueEl: HTMLDivElement;
  private readonly descEl: HTMLParagraphElement;
  private readonly keepBtn: HTMLButtonElement;
  private readonly sellBtn: HTMLButtonElement;

  private onKeep: (() => void) | null = null;
  private onSell: (() => void) | null = null;
  private _isOpen = false;

  constructor(container: HTMLElement) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'trophy-backdrop';
    this.backdrop.innerHTML = `
      <div class="trophy-card" role="dialog" aria-modal="true" aria-label="Trophy Catch Card">
        <div class="trophy-portrait-wrap">
          <img class="trophy-portrait" alt="Caught fish portrait" />
          <div class="trophy-badges">
            <span class="trophy-badge">Trophy Catch!</span>
            <span class="trophy-badge trophy-record" style="display:none;">New Record!</span>
          </div>
        </div>
        <div class="trophy-body">
          <div class="trophy-heading">
            <div class="trophy-species"></div>
            <div class="trophy-meta"></div>
          </div>
          <div class="trophy-stats">
            <div class="trophy-stat">
              <div class="trophy-stat-label">Weight</div>
              <div class="trophy-stat-value" data-field="weight">0 lb</div>
            </div>
            <div class="trophy-stat">
              <div class="trophy-stat-label">Length</div>
              <div class="trophy-stat-value" data-field="length">0 in</div>
            </div>
            <div class="trophy-stat">
              <div class="trophy-stat-label">Value</div>
              <div class="trophy-stat-value money" data-field="value">$0</div>
            </div>
          </div>
          <p class="trophy-desc"></p>
          <div class="trophy-actions">
            <button type="button" class="aw-btn" data-action="keep">Keep (Livewell)</button>
            <button type="button" class="aw-btn aw-btn-gold" data-action="sell">Sell Fish</button>
          </div>
        </div>
      </div>
    `;

    this.portraitImg = this.backdrop.querySelector('.trophy-portrait')!;
    this.recordBadge = this.backdrop.querySelector('.trophy-record')!;
    this.speciesEl = this.backdrop.querySelector('.trophy-species')!;
    this.metaEl = this.backdrop.querySelector('.trophy-meta')!;
    this.weightEl = this.backdrop.querySelector('[data-field="weight"]')!;
    this.lengthEl = this.backdrop.querySelector('[data-field="length"]')!;
    this.valueEl = this.backdrop.querySelector('[data-field="value"]')!;
    this.descEl = this.backdrop.querySelector('.trophy-desc')!;
    this.keepBtn = this.backdrop.querySelector('[data-action="keep"]')!;
    this.sellBtn = this.backdrop.querySelector('[data-action="sell"]')!;

    this.keepBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cb = this.onKeep;
      this.hide();
      cb?.();
    });

    this.sellBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const cb = this.onSell;
      this.hide();
      cb?.();
    });

    container.appendChild(this.backdrop);
  }

  get isOpen(): boolean {
    return this._isOpen;
  }

  show(record: CaughtFishRecord, onKeep: () => void, onSell: () => void): void {
    this.onKeep = onKeep;
    this.onSell = onSell;
    this._isOpen = true;

    this.portraitImg.src = record.portraitSrc;
    this.portraitImg.alt = record.species.name;
    this.recordBadge.style.display = record.isNewRecord ? 'inline-flex' : 'none';
    this.speciesEl.textContent = record.species.name;
    this.metaEl.textContent = `${record.species.subtitle} • ${record.species.zoneLabel} • ${Math.round(record.depthCaughtFt)} ft`;
    this.weightEl.textContent = `${record.weightLbs.toFixed(1)} lb`;
    this.lengthEl.textContent = `${record.lengthIn.toFixed(1)} in`;
    this.valueEl.textContent = `$${record.value}`;
    this.descEl.textContent = record.species.description;
    this.sellBtn.textContent = `Sell (+$${record.value})`;

    this.backdrop.classList.add('visible');
  }

  hide(): void {
    this._isOpen = false;
    this.onKeep = null;
    this.onSell = null;
    this.backdrop.classList.remove('visible');
  }
}
