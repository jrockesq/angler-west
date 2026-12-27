import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CaughtFishRecord, FishSpeciesId } from '../data/fishData';

const GLB_PORTRAIT_CACHE = new Map<FishSpeciesId, string>();
const GLB_ROT_OFFSET: Partial<Record<FishSpeciesId, { z?: number }>> = {
  white_sturgeon: { z: -Math.PI / 2 },
};

export class TrophyCard {
  private readonly backdrop: HTMLDivElement;
  private readonly portraitWrap: HTMLDivElement;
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
  private activeFallbackSvg: string | null = null;
  private currentRecordUid: string | null = null;
  private currentSpeciesId: FishSpeciesId | null = null;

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

    this.portraitWrap = this.backdrop.querySelector('.trophy-portrait-wrap')!;
    this.portraitImg = this.backdrop.querySelector('.trophy-portrait')!;
    this.portraitImg.addEventListener('load', () => {
      this.portraitImg.classList.add('loaded');
      this.portraitWrap.classList.remove('loading');
    });
    this.portraitImg.addEventListener('error', () => {
      if (!this.currentSpeciesId) return;
      const uid = this.currentRecordUid;
      const speciesId = this.currentSpeciesId;
      const cached = GLB_PORTRAIT_CACHE.get(speciesId);
      if (cached) {
        if (this.portraitImg.src !== cached) this.portraitImg.src = cached;
        return;
      }
      // If we already tried the fallback SVG, stop retrying
      if (this.activeFallbackSvg && this.portraitImg.src === this.activeFallbackSvg) {
        this.portraitImg.classList.add('loaded');
        this.portraitWrap.classList.remove('loading');
        return;
      }
      // Keep the dark shimmer while rendering the real 3D GLB snapshot; only fall back to SVG on true failure
      void this.renderGlbPortrait(speciesId).then((dataUrl) => {
        if (!this._isOpen || this.currentRecordUid !== uid) return;
        if (dataUrl) {
          this.portraitImg.src = dataUrl;
        } else if (this.activeFallbackSvg) {
          this.portraitImg.src = this.activeFallbackSvg;
        }
      });
    });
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

  private async renderGlbPortrait(speciesId: FishSpeciesId): Promise<string | null> {
    const existing = GLB_PORTRAIT_CACHE.get(speciesId);
    if (existing) return existing;

    let renderer: THREE.WebGLRenderer | null = null;
    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(`assets/models/fish/${speciesId}.glb`);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const rawBox = new THREE.Box3().setFromObject(model);
      if (rawBox.isEmpty()) return null;
      const rawSize = rawBox.getSize(new THREE.Vector3());

      // Normalize longest axis along +X (broadside view facing right) and upright +Y
      const orient = new THREE.Matrix4();
      if (rawSize.z >= rawSize.x && rawSize.z >= rawSize.y) {
        orient.makeRotationY(Math.PI / 2);
      } else if (rawSize.y >= rawSize.x && rawSize.y >= rawSize.z) {
        orient.makeRotationZ(Math.PI / 2);
      }

      const scene = new THREE.Scene();
      const fishGroup = new THREE.Group();
      const combined = new THREE.Box3();

      model.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const geo = obj.geometry.clone();
        geo.applyMatrix4(obj.matrixWorld);
        geo.applyMatrix4(orient);
        if (GLB_ROT_OFFSET[speciesId]?.z) {
          geo.applyMatrix4(new THREE.Matrix4().makeRotationX(GLB_ROT_OFFSET[speciesId]!.z!));
        }
        geo.computeBoundingBox();
        if (geo.boundingBox) combined.union(geo.boundingBox);

        const cloneMat = (m: THREE.Material): THREE.Material => {
          const cm = m.clone();
          materials.push(cm);
          return cm;
        };
        const mat = Array.isArray(obj.material) ? obj.material.map(cloneMat) : cloneMat(obj.material);
        geometries.push(geo);
        fishGroup.add(new THREE.Mesh(geo, mat));
      });

      if (geometries.length === 0 || combined.isEmpty()) return null;

      // Center & scale fish neatly to fit the 360x180 snapshot frame
      const center = combined.getCenter(new THREE.Vector3());
      const size = combined.getSize(new THREE.Vector3());
      fishGroup.position.set(-center.x, -center.y, -center.z);

      const maxDim = Math.max(0.01, size.x, size.y * 1.9);
      const scale = 3.2 / maxDim;
      const wrapper = new THREE.Group();
      wrapper.add(fishGroup);
      wrapper.scale.setScalar(scale);
      // Slight 3/4 turn for depth
      wrapper.rotation.y = 0.16;
      scene.add(wrapper);

      // Warm sunlit studio lighting
      scene.add(new THREE.HemisphereLight(0xeef7ff, 0x3b5860, 1.35));
      const key = new THREE.DirectionalLight(0xfff4dd, 2.0);
      key.position.set(2.5, 3.2, 4.5);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x9bd6e8, 0.85);
      rim.position.set(-3.0, 1.5, -2.5);
      scene.add(rim);

      const width = 360;
      const height = 180;
      const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
      camera.position.set(0, 0.1, 4.8);
      camera.lookAt(0, 0, 0);

      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.setSize(width, height, false);
      renderer.setPixelRatio(1);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x000000, 0);
      renderer.render(scene, camera);

      const dataUrl = renderer.domElement.toDataURL('image/png');
      GLB_PORTRAIT_CACHE.set(speciesId, dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      if (renderer) {
        renderer.dispose();
        renderer.forceContextLoss();
      }
    }
  }

  private buildFallbackPortrait(speciesId: FishSpeciesId, name: string, accent: string): string {
    const safeName = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeAccent = accent.replace(/[^#a-zA-Z0-9]/g, '') || '#6fbf59';

    let fishMarkup = '';
    if (speciesId === 'yellow_perch') {
      // Spiny dorsal fins, olive-yellow striped body, reddish lower fins
      fishMarkup = `
        <path d="M-78,0 L-116,-24 L-104,0 L-116,24 Z" fill="#c95b38"/>
        <path d="M-42,-26 L-2,-52 L20,-28 Z" fill="#5e6b32"/>
        <path d="M22,-28 L46,-42 L62,-22 Z" fill="#7c8738"/>
        <path d="M-28,24 L-8,46 L10,24 Z" fill="#cf5d35"/>
        <ellipse cx="0" cy="0" rx="82" ry="32" fill="${safeAccent}"/>
        <path d="M-38,-28 L-28,18 M-14,-31 L-6,20 M10,-31 L16,18 M34,-26 L38,14 M54,-18 L56,10" stroke="#2c3518" stroke-width="6" stroke-linecap="round" opacity="0.65"/>
        <ellipse cx="6" cy="14" rx="58" ry="12" fill="#f5e69a" opacity="0.45"/>
        <circle cx="56" cy="-6" r="6.5" fill="#f4cf4a"/>
        <circle cx="57" cy="-6" r="3.5" fill="#101816"/>`;
    } else if (speciesId === 'golden_carp') {
      // Deep-bodied golden carp with broad forked tail, long dorsal fin, and barbels
      fishMarkup = `
        <path d="M-86,0 L-128,-34 L-108,0 L-128,34 Z" fill="#b96d24"/>
        <path d="M-56,-34 Q-12,-62 46,-36 L40,-24 L-52,-22 Z" fill="#c97d2c"/>
        <path d="M-38,34 Q-10,56 18,32 Z" fill="#c97d2c"/>
        <path d="M18,32 Q36,52 50,24 Z" fill="#d98c32"/>
        <ellipse cx="0" cy="0" rx="92" ry="44" fill="${safeAccent}"/>
        <path d="M-40,-12 Q-30,0 -40,12 M-18,-20 Q-8,-4 -18,12 M6,-22 Q16,-4 6,14 M28,-18 Q36,-2 28,14" stroke="#8f5b18" stroke-width="2.5" fill="none" opacity="0.42"/>
        <ellipse cx="10" cy="20" rx="58" ry="16" fill="#fbe29b" opacity="0.38"/>
        <path d="M88,8 Q98,18 92,24" stroke="#b96d24" stroke-width="3" fill="none" stroke-linecap="round"/>
        <circle cx="62" cy="-10" r="6" fill="#1f170c"/>
        <circle cx="64" cy="-12" r="2" fill="#fff"/>`;
    } else if (speciesId === 'smallmouth_bass') {
      // Bronze streamlined bass with notched dorsal and faint vertical bars
      fishMarkup = `
        <path d="M-86,0 L-122,-28 L-110,0 L-122,28 Z" fill="#6d5932"/>
        <path d="M-48,-28 Q-20,-50 8,-30 Q30,-48 56,-24 L50,-18 L-44,-18 Z" fill="#705d36"/>
        <path d="M-24,26 Q-4,48 16,26 Z" fill="#7c683d"/>
        <ellipse cx="0" cy="0" rx="88" ry="34" fill="${safeAccent}"/>
        <path d="M-44,-26 L-36,16 M-20,-30 L-12,20 M6,-30 L12,18 M30,-26 L34,14" stroke="#3c3018" stroke-width="5" stroke-linecap="round" opacity="0.36"/>
        <ellipse cx="10" cy="14" rx="56" ry="13" fill="#e8dcbe" opacity="0.28"/>
        <circle cx="58" cy="-8" r="6" fill="#a84a2a"/>
        <circle cx="59" cy="-8" r="3" fill="#111"/>`;
    } else {
      fishMarkup = `
        <path d="M-92,0 L-126,-28 L-114,0 L-126,28 Z" fill="${safeAccent}" opacity="0.92"/>
        <ellipse cx="0" cy="0" rx="92" ry="38" fill="${safeAccent}"/>
        <path d="M-36,-32 Q-6,-56 26,-34 Z" fill="${safeAccent}" opacity="0.82"/>
        <path d="M-12,34 Q6,50 22,34 Z" fill="${safeAccent}" opacity="0.72"/>
        <ellipse cx="8" cy="14" rx="58" ry="16" fill="#ffffff" opacity="0.18"/>
        <circle cx="58" cy="-10" r="6" fill="#102028"/>
        <circle cx="60" cy="-12" r="2" fill="#ffffff"/>`;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 180">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1b3a44"/>
          <stop offset="100%" stop-color="#0f232b"/>
        </linearGradient>
      </defs>
      <rect width="360" height="180" rx="14" fill="url(#bg)"/>
      <g transform="translate(182 84)">${fishMarkup}</g>
      <text x="180" y="156" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="700" fill="#e6f2f0">${safeName}</text>
    </svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  show(record: CaughtFishRecord, onKeep: () => void, onSell: () => void): void {
    this.onKeep = onKeep;
    this.onSell = onSell;
    this._isOpen = true;
    this.currentRecordUid = record.uid;
    this.currentSpeciesId = record.species.id;

    this.activeFallbackSvg = this.buildFallbackPortrait(
      record.species.id,
      record.species.name,
      record.species.accentColor
    );
    // Reset visual state so no prior fish or placeholder SVG flashes while loading
    this.portraitImg.classList.remove('loaded');
    this.portraitWrap.classList.add('loading');
    const cachedGlb = GLB_PORTRAIT_CACHE.get(record.species.id);
    this.portraitImg.src = cachedGlb ?? record.portraitSrc;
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
