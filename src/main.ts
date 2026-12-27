import * as THREE from 'three';
import './styles.css';
import { SoundFx } from './audio/soundFx';
import type { BaitId, CaughtFishRecord, FishSpeciesId } from './data/fishData';
import {
  BAIT_MAP,
  computeEffectiveGear,
  GEAR_MAP,
  VESSEL_MAP,
  type GearConfig,
  type GearTierId,
  type VesselId,
} from './data/gearData';
import { FishingLoop } from './systems/FishingLoop';
import { MarketplaceModal } from './ui/MarketplaceModal';
import { ShopHud } from './ui/ShopHud';
import { TouchControls } from './ui/TouchControls';
import { TrophyCard } from './ui/TrophyCard';
import { LakeWorld } from './world/LakeWorld';
import { PlayerController } from './world/PlayerController';

function boot(): void {
  const gameRoot = document.getElementById('game-root');
  const uiRoot = document.getElementById('ui-root');
  if (!gameRoot || !uiRoot) return;

  // Renderer & Scene
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  gameRoot.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.25, 320);

  // Economy & Inventory
  let cash = 0;
  const ownedGear = new Set<GearTierId>(['cane_pole']);
  let effectiveGear: GearConfig = computeEffectiveGear(ownedGear);
  const ownedBaits = new Set<BaitId>(['worm']);
  let activeBait: BaitId = 'worm';
  const ownedVessels = new Set<VesselId>(['kayak']);
  let activeVessel: VesselId = 'kayak';
  let livewell: CaughtFishRecord[] = [];
  const personalBests = new Map<FishSpeciesId, number>();

  const soundFx = new SoundFx();
  const world = new LakeWorld(scene);
  const player = new PlayerController(scene, camera, world);

  const trophyCard = new TrophyCard(uiRoot);
  const marketplace = new MarketplaceModal(uiRoot, {
    onBuyGear: (gearId) => {
      if (ownedGear.has(gearId)) return;
      const item = GEAR_MAP[gearId];
      if (cash < item.cost) return;
      cash -= item.cost;
      ownedGear.add(gearId);
      effectiveGear = computeEffectiveGear(ownedGear);
      soundFx.playCash();
      shopHud.showToast(`${item.name} equipped!`);
      syncEconomy();
    },
    onBuyOrEquipBait: (baitId) => {
      const item = BAIT_MAP[baitId];
      if (!ownedBaits.has(baitId)) {
        if (cash < item.cost) return;
        cash -= item.cost;
        ownedBaits.add(baitId);
        soundFx.playCash();
        shopHud.showToast(`Bought & equipped ${item.name}!`);
      } else {
        shopHud.showToast(`Equipped ${item.name}.`);
      }
      activeBait = baitId;
      syncEconomy();
    },
    onBuyOrEquipVessel: (vesselId) => {
      const item = VESSEL_MAP[vesselId];
      if (!ownedVessels.has(vesselId)) {
        if (cash < item.cost) return;
        cash -= item.cost;
        ownedVessels.add(vesselId);
        soundFx.playCash();
        shopHud.showToast(`Purchased ${item.name}! Press [F] at dock to launch.`);
      } else {
        shopHud.showToast(`Selected ${item.name}.`);
      }
      activeVessel = vesselId;
      player.setVessel(vesselId);
      syncEconomy();
    },
  });

  const shopHud = new ShopHud(uiRoot, {
    onOpenMarketplace: () => {
      marketplace.toggle();
    },
    onSellLivewell: () => {
      if (livewell.length === 0) return;
      const total = livewell.reduce((acc, r) => acc + r.value, 0);
      const count = livewell.length;
      cash += total;
      livewell = [];
      soundFx.playCash();
      shopHud.showToast(`Sold ${count} fish from Livewell for +$${total}!`);
      syncEconomy();
    },
    onToggleMute: () => {
      soundFx.unlock();
      soundFx.muted = !soundFx.muted;
      return soundFx.muted;
    },
    onToggleCamMode: () => {
      const mode = fishing.toggleCamMode();
      shopHud.showToast(
        mode === 'SEGA_LURE' ? 'Sega Underwater Lure Cam enabled' : 'Surface Bobber Cam enabled'
      );
    },
  });

  const fishing = new FishingLoop(scene, world, player, soundFx, {
    getGear: () => effectiveGear,
    getBait: () => activeBait,
    getPersonalBest: (id) => personalBests.get(id) ?? 0,
    onToast: (msg, alert) => shopHud.showToast(msg, alert),
    onLanded: (record) => {
      if (record.isNewRecord) {
        personalBests.set(record.species.id, record.weightLbs);
      }
      trophyCard.show(
        record,
        () => {
          livewell.push(record);
          shopHud.showToast(`Kept ${record.species.name} (${record.weightLbs.toFixed(1)} lb) in Livewell`);
          fishing.resetToIdle();
          syncEconomy();
        },
        () => {
          cash += record.value;
          soundFx.playCash();
          shopHud.showToast(`Sold ${record.species.name} for +$${record.value}!`);
          fishing.resetToIdle();
          syncEconomy();
        }
      );
    },
  });

  function syncEconomy(): void {
    const vesselLabel =
      player.mode === 'KAYAK' ? VESSEL_MAP[activeVessel].shortLabel : 'On Foot';
    const livewellValue = livewell.reduce((acc, r) => acc + r.value, 0);
    shopHud.updateEconomy(cash, vesselLabel, livewell.length, livewellValue);
    marketplace.update({
      cash,
      ownedGear,
      ownedBaits,
      activeBait,
      ownedVessels,
      activeVessel,
    });
  }

  function handleToggleVessel(): void {
    if (fishing.state !== 'IDLE') return;
    if (player.toggleKayak()) {
      soundFx.unlock();
      soundFx.playSplash(0.75);
      shopHud.showToast(
        player.mode === 'KAYAK'
          ? `${VESSEL_MAP[activeVessel].shortLabel} launched! Head north for Drop-Off & Deep Basin.`
          : 'Docked safely.'
      );
      syncEconomy();
    }
  }

  const touchControls = new TouchControls(uiRoot, {
    onStickChange: (x, y) => {
      player.setVirtualStick(x, y);
    },
    onCastDown: () => {
      fishing.onActionDown();
    },
    onCastUp: () => {
      fishing.onActionUp();
    },
    onReelDown: () => {
      fishing.onReelDown();
    },
    onReelUp: () => {
      fishing.onReelUp();
    },
    onTwitch: () => {
      if (fishing.state === 'RETRIEVING') {
        soundFx.unlock();
        fishing.onTwitch();
      }
    },
    onToggleVessel: () => {
      handleToggleVessel();
    },
  });

  if (touchControls.enabled) {
    document.body.classList.add('is-touch');
  }

  function updatePrompt(): void {
    if (touchControls.enabled) {
      return;
    }
    switch (fishing.state) {
      case 'CHARGING':
        shopHud.setPrompt('Release [Space] / Click to Cast');
        return;
      case 'CASTING':
        shopHud.setPrompt('Casting line...');
        return;
      case 'WAITING':
        shopHud.setPrompt('Watch the bobber & rod tip... ([Space] Reel Back • [V] Switch Cam)');
        return;
      case 'RETRIEVING':
        shopHud.setPrompt('Hold [Space]/Click to Reel • Release to Float • [W] Twitch • [V] Switch Cam');
        return;
      case 'BITE':
        shopHud.setPrompt('HOOK SET! Press [Space] / Click NOW!');
        return;
      case 'FIGHTING':
        shopHud.setPrompt('Hold [Space] to Reel • [A]/[D] Steer against runs');
        return;
      case 'LANDED':
        shopHud.setPrompt('Nice catch!');
        return;
      case 'IDLE': {
        if (player.mode === 'KAYAK') {
          const dockHint = player.canDockKayak() ? ' • [F] Dock' : '';
          shopHud.setPrompt(`[W/S] Paddle • [A/D] Turn • [Space] Hold to Cast${dockHint}`);
        } else {
          const boardHint = player.canBoardKayak() ? ` • [F] Board ${VESSEL_MAP[activeVessel].shortLabel}` : '';
          shopHud.setPrompt(`[WASD] Walk • [Q/E] Orbit • [Space] Hold to Cast${boardHint}`);
        }
      }
    }
  }

  // Input handlers
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (trophyCard.isOpen || marketplace.isOpen) {
      if (e.code === 'Escape' && marketplace.isOpen) marketplace.hide();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      fishing.onActionDown();
    } else if (e.code === 'KeyV') {
      const mode = fishing.toggleCamMode();
      shopHud.showToast(
        mode === 'SEGA_LURE' ? 'Sega Underwater Lure Cam enabled' : 'Surface Bobber Cam enabled'
      );
    } else if (e.code === 'KeyW' && fishing.state === 'RETRIEVING') {
      soundFx.unlock();
      fishing.onTwitch();
    } else if (e.code === 'KeyF' && fishing.state === 'IDLE') {
      handleToggleVessel();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      fishing.onActionUp();
    }
  });

  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || trophyCard.isOpen || marketplace.isOpen) return;
    if (touchControls.enabled && e.pointerType === 'touch') return;
    fishing.onActionDown();
  });

  window.addEventListener('pointerup', (e) => {
    if (e.button !== 0) return;
    if (touchControls.enabled && e.pointerType === 'touch') return;
    fishing.onActionUp();
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  syncEconomy();

  // Main loop
  let lastTime = performance.now();
  function animate(now: number): void {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    world.update(dt);
    player.update(
      dt,
      fishing.isMovementLocked() || trophyCard.isOpen || marketplace.isOpen,
      fishing.getFocusPoint(),
      fishing.getUnderwaterCamera()
    );
    fishing.update(dt);
    world.setUnderwaterAtmosphere(fishing.isUnderwaterCamActive(), camera.position, dt);

    if (player.mode === 'KAYAK') {
      const d = world.getWaterDepthFt(player.position.x, player.position.z);
      shopHud.updateDepthReadout(true, d, world.getZoneLabel(d));
    } else {
      shopHud.updateDepthReadout(false, 0, '');
    }

    shopHud.updateFishingHud(fishing.getSnapshot(), effectiveGear);
    touchControls.update(
      fishing.state,
      player.canBoardKayak(),
      player.canDockKayak(),
      VESSEL_MAP[activeVessel].shortLabel,
      trophyCard.isOpen || marketplace.isOpen
    );
    updatePrompt();

    renderer.render(scene, camera);
  }

  requestAnimationFrame(animate);
}

boot();
