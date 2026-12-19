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

## Trophy Catch Card Portraits (Semi-Realistic)
- Landscape painterly / semi-realistic portrait shown on the Trophy Catch Card when a fish is landed.
- Recommended aspect ratio: ~`7:4` (e.g. `560×320` or `1120×640`).

Filenames:
- `rainbow_trout_trophy.png`
- `lake_trout_trophy.png`
- `largemouth_bass_trophy.png`
- `white_sturgeon_trophy.png`
