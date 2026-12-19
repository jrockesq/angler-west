# Fish Art Override Directory

Drop real cutout PNGs into this folder to automatically override the built-in procedural placeholders with **zero code changes**.

## In-Water Swim Sprites (2D Cel-Shaded)
- Transparent background PNG, **side-profile facing RIGHT**, snout near the right edge, tail near the left edge.
- Keep **zero sprite trimming** (consistent canvas padding) so the `Phaser.GameObjects.Rope` vertex spine math stays tightly aligned to the mouth anchor and tail tip.
- Recommended aspect ratio: ~`2.3:1` (e.g. `512×220` or `1024×440`).

Filenames:
- `rainbow_trout.png`
- `lake_trout.png`
- `largemouth_bass.png`
- `white_sturgeon.png`

## Optional 3/4 Turn Frames (Turn Style A/B Tester)
- Optional transparent PNG shown for the middle ~130ms of a turn when **Turn Style = 3/4 Turn Frame** in the Physics Lab.
- Use the **same canvas framing as the swim sprite** (snout at the right edge, vertically centered, zero trimming), drawn heading to the right; it is mirrored automatically for leftward turns.
- Missing files are ignored: the game falls back to Smooth Squash (plus a placeholder badge in Lab Preview).

Filenames:
- `rainbow_trout_turn.png`
- `lake_trout_turn.png`
- `largemouth_bass_turn.png`
- `white_sturgeon_turn.png`

## Trophy Catch Card Portraits (Semi-Realistic)
- Landscape painterly / semi-realistic portrait shown on the Trophy Catch Card when a fish is landed.
- Recommended aspect ratio: ~`7:4` (e.g. `560×320` or `1120×640`).

Filenames:
- `rainbow_trout_trophy.png`
- `lake_trout_trophy.png`
- `largemouth_bass_trophy.png`
- `white_sturgeon_trophy.png`
