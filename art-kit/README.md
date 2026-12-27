# Sacred Holes art kit

Made for this game by Claude, procedurally. No third-party assets. Fonts used only to draw signs: Anton and Noto Sans CJK (SIL OFL), DejaVu Sans.
Direction: Demon's Souls weight, Zelda-style play with the world, cyberpunk light. All names and marks are original.

## code/ (TypeScript, no build steps, no dependencies beyond three)
- `locomotion.ts` Movement: acceleration and curved turns, sprint, jump with coyote time and short hop, dodge roll and backstep with i-frames, sprint-slide, ledge mantle, short glide, stamina, 0.22 s input buffer, lock-on strafe. Fixed 120 Hz inside, interpolated `view` for rendering. You supply `ground`, `slide` and `ledge` from the existing collision.
  - Render from `view`, not `pos`. Drive the walk/run clip time from `out.stride` so feet do not skate. Apply `out.lean` and `out.pitch` to the hips. Play footsteps on `out.step`. Crouch on `out.squash`.
  - Start attacks only when `out.canAct`; call `lock()` / `release()` around them and `impulse()` for the step. Skip damage while `out.invulnerable`.
  - All feel numbers are in `TUNE`.
- `foliage.ts` Grass and fibre-optic reeds: bends round anything that calls `touch`, reeds light up, `cut` for sword arcs, `ignite` spreads fire with wind and is slowed by rain, `reset` at checkpoints. One draw call. About 0.014 ms CPU per frame; roughly 800k triangles at 26,000 tufts, so use about 9,000 on low settings.
- `locomotion.test.ts` Run: `node --experimental-strip-types locomotion.test.ts`

## props.glb (metres, Y up, one shared 2048 material)
prop_greatsword (origin at guard, blade +Y), prop_bell_cracked, prop_knight_statue, prop_candelabra, prop_pew_broken, prop_rubble, prop_cables_8m. Origins on the floor except the sword and cables.

## tex/
- `church_floor_*` seamless, 4 m per tile. Normal maps are OpenGL (+Y), as three.js expects. Only colour files are sRGB.
- `fire_flipbook_8x8.png` 64 frames, loops, about 24 fps, additive. `ember.png` additive sprite.
- `rain_ripple_normal_4x4.jpg` 16 looping frames, about 20 fps, 2 m per tile, puddles only.
- `glass_rose.png`, `glass_lancet_*.png` emissive map plus alpha; holes are missing panes. Start at emissiveIntensity 3.
- `neon_atlas.jpg` black background, use as emissive with additive blending; cells in `neon_atlas.json`. Start at intensity 4.
