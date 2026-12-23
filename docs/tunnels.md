# Lava tunnels (`?level=tunnels`)

The fourth stage, opened with `?level=tunnels` or from the "Select stage" picker (`src/stageSelect.ts`;
the still is `src/assets/stages/tunnels.jpg`). It's the lava tube area of the progression plan,
built as a maze with a vertical side: small lava tubes on two floors under a lava field. Holes in
the upper floor drop the lizard into the tubes below, and the way through needs both floors;
rubble piles under holes in the lower tubes' roofs climb back up. Skylights let the sun
in. Past the jameo, a wide collapse open to the sky in the south-east, the tube runs on into a sea
mouth: a flooded tube end opening onto a cove, and the run ends on the cove's beach, looking across
the water at the outer islet where Galapagos sea lions bask (the final stage, not built yet). Barn
owls roost up two of the skylights and hunt by sound; whitetip reef shark pups rest in the flooded
mouth. Everything lives in `src/tunnels/`; it reuses the dunes' `Markers` and run HUD and the shared
player, camera and water.

## The rock (`assets-src/tunnels.py`)

The layout lives in the Python script, not in TypeScript: `TUBES` (polylines on floor 0 or 1),
`ROOMS`, `HOLES` (round `drop` holes and the `gap` across the north tube), `RAMPS` (rubble piles),
`SKYLIGHTS`, `JAMEO`, `POOLS`, `START`, `FINISH`, `ISLET`, `ROOSTS`, and `KEEP_CLEAR` (lanes the
fallen blocks stay out of: the routes the tests walk, holes, rubble piles, the start). Running it
(`npm run assets`, Python 3.11 with `bpy`, `scikit-image` and `scipy`; about 50 s) writes three
files the game reads:

- `src/assets/tunnels.glb`: the rock, one mesh. A signed distance field of the air meshed by
  marching cubes on a 3 cm grid and decimated to ~160k triangles. Faces point into the air. Real
  lava tubes aren't smooth pipes, so the field has: tubes whose width and height wander along their
  length (`tube_sdf`), lava benches (the ledges a falling flow leaves along the walls), big lumps and
  knobs on walls and roofs, an upper floor that sags a few millimetres, ragged lobed drop holes and
  skylights that flare open at the top, rims broken back near the gap's crossing, and **breakdown**:
  rotated, chamfered blocks of fallen roof (`make_blocks`), heaps under the skylights, a ring in the
  jameo and pieces scattered every ~20 cm along the tubes, 2.5 to 12 cm high so the lizard can
  clamber over most of them. The rubble stairs are jumbled slabs too (skewed, chipped, overlapping,
  with the centre tread of each riser kept exact). Each vertex carries baked ambient occlusion
  (`occlusion`, in the `COLOR_0` attribute).
- `src/assets/tunnels-light.bin`: baked light on a 6 cm grid, two bytes a cell: `sun` (open sky
  straight up along the sun's slant, `SUN_OFFSET`) and `glow` (sunlight spread through the air,
  dimming with distance round corners).
- `src/assets/tunnels.json`: the layout, read by `src/tunnels/layout.ts` (with `keepClear`, the lanes
  kept clear of blocks and of solid litter, and `floorGrid`, the size of the next file's grid).
- `src/assets/tunnels-floor.bin`: per 3 cm cell of each floor, 3 cm over it, the distance to the nearest
  rock (mm) and the air's height over the floor (4 mm steps, 255 open to the sky), for laying the litter.

## Litter on the floors (`src/tunnels/litter.ts`, `assets-src/tunnels_litter.py`)

The nature-photo pass (2026-12-22, from iNaturalist photos of the Santa Cruz and Isabela tubes): a tube
floor is never a clean pour. `TunnelsLitter` lays, from its own random numbers (SEED 131), by the floor
grid and the baked light:

- grit (tiny, mostly fine) and angular chips, in heaps against the walls and round fallen blocks and
  thin down the middle, bare stretches between; flat plates of fallen roof; reddish-brown silt
  washed into low spots in the dark stretches (never in the light);
- lavacicles hanging in clusters from the roofs (placed by a ray up to the rock);
- climbable stones (1.4 to 3 cm, solid hulls) only by the walls and off the routes (`KEEP_CLEAR`,
  holes, rubble piles, the pool, roosts, start, finish);
- relief in the lower floor itself (`floorRelief` in layout.ts): pahoehoe lobes and hollows a few mm
  each way, hummocky soil up to ~1.4 cm in the jameo, flat at the rubble piles' feet. The upper floor
  stays as generated: deeper sags there left a spot in the south room the lizard couldn't walk out of;
- the twilight zone under skylights, holes and the jameo: moss cushions in little groups, pinnate
  ferns by the walls (anywhere in the jameo), maidenhair at the wet foot of the walls, pennywort, and
  grass tufts where the sun falls (thickest on the jameo's soil, with its rubble); all only where the glow is over about 0.25;
- at the sea mouth and on the cove's beach, a beach of sea-worn black cobbles, green with algae at
  the water, the bigger ones solid.

Everything is drawn unlit with the light baked into its colours like the rock, merged per 0.75 m tile
and floor, drawn within 2.6 m of the camera (grit 1.5 m), and cut by the camera's section like the
rock (`RockSection.cut`). The lower floor's painted detail (`floorDetail`) is mixed in at 35% here,
since the chips and grit are now modelled. Hook `litter()`; test "the floors carry litter".

`assets-src/tunnels.py --plan out.png` draws both floors from above without meshing, for checking a
layout change.

Floors: the lower floor is the game's heightfield at `FLOORS[0]` (0 m), drawn and collided as on the
other levels (`tunnelsHeight`; the lower tubes' walls run straight down past it). The upper floor is
the rock mesh at `FLOORS[1]` (0.42 m, on a grid plane so it's exactly flat). The lava field is at
`TOP`. Tubes are about 0.44 m wide and 0.3 m high.

## Wiring

- `src/level.ts` knows `'tunnels'`. `terrain.ts` uses a 10 m square, drawn unlit
  (`MeshBasicMaterial`) with the light baked into its colours, and a coarse outer grid out to 34 m
  (not under the tubes, `z < 2.5`) with its own fog-free material, so the sea and islet read in
  daylight from inside. `tunnelsHeight` (layout.ts) is the lower floor with a little roughness
  (ropy darkening in `tunnelsColour`), the cove south of `coveZ` (sand, boulders, the sea bed of the
  mouth's channel) and outside the square the sea floor rising to the islet (`outerHeight`).
  `water.ts` has a sheet over the whole south (`SHEET`), looking like the seep inside and the open sea
  outside (`OPEN_SEA`); `OCEAN_X0` is off so the flooded dip is swimmable.
- `src/tunnels/main.ts` is the level's main, built like the lagoon's. Hooks are `window.__tunnels`
  (`TunnelsTestHooks` in `src/debug/testHooks.ts`, built in `createTunnelsHooks.ts`).
- Step order per physics tick: run (floors, drops, climbs, leaps, basking, finish, goals), owls,
  sharks, climate and vitals, player, Rapier. While caught, input is held still.
- `rock.ts` loads the rock and draws it faceted (non-indexed, one colour per face): `rockColour`
  (stone by facing, toon bands of the baked glow, warm sun patches, sparse moss where sun falls on an
  upward face) times `rockShade` (a fixed key light on the face normal and bands of the baked AO), so
  lumps and blocks read even unlit. Detail finer than the faces is added per pixel from world
  position (`ROCK_DETAIL` in `rock.ts`): high-water lines along the walls, pitted grain, clusters of
  cream and gold bacterial mat on roofs and upper walls, glints on the glaze; the lower floor gets
  `floorDetail` (pahoehoe ropes, lobe seams, fallen chips) through `darkenGroundUnderRock`. The collider is the indexed mesh, a trimesh
  (`FIX_INTERNAL_EDGES`), so the lizard stands on exactly what is drawn. It also adds the sunbeams,
  slanted additive cylinders under each skylight and into the jameo.
- Camera (`section.ts`): the follow camera eases in where the tube closes in (`EasedArm`: 0.3 m,
  never under 0.17 m, in at 2.5/s, out at 1.5/s; no snapping in, which the user found jerky), and
  rock nearer the camera than the lizard is cut away (`RockSection`): rock closer to the camera than
  to the point on the lizard it looks at, never at or below the lizard's feet. Rock nearer the
  lizard, beside it or past it stays (the user's asks, 2026-11-18). Through a cut the eye sees into the solid: the rock's back
  faces draw as its dark inside, and the ground inside the rock (where the lower floor isn't open,
  `floorOpen`), which closes the rock's underside, draws the same dark (`darkenGroundUnderRock`),
  so nothing outside the maze shows except through real openings. Don't bring back a cut that is
  always there round the lizard (an earlier cone read as a see-through circle) or a camera in the
  rock with nothing cut (the outside showed through). Hook `cameraClear` (nothing drawn between the
  camera and the lizard) backs the test that turns the camera in three tubes.
- Nothing gets in under the maze; there is no put-back, it must stay impossible. The rock's sides
  are closed a few centimetres inside the square. On the lower floor the rock is straight columns
  below knee height (solid wherever there is rock anywhere up to 6 cm over the floor), so the
  heightfield, which dips below the floor in the pool and the cove, never runs on under a lip of
  rock. And a climb needs a clear path (`PlayerController.blocked`): the climb's down-cast starts
  inside the rock when the lizard faces a wall and would otherwise find the ground behind it.
  `floor_air` in the generator marks where the lower floor is open (hook `floorOpen`), for the test
  that pushes into the walls round the pool and the cove.
- Lighting: nothing underground casts live shadows. Each frame the hemisphere and sun intensities
  follow the baked light at the lizard's feet, and a weak point light on the camera keeps the dark
  lizard readable against dark rock. The fog is dark and close inside and eases to the sky's far fog
outside (`outside()`, by the camera); underwater it goes from dark green to the sea's.

## Movement constraints that shaped the layout

- The physics capsule stays level (`docs/player.md`), so the lizard can't stand on ground steeper
  than ~14°: with nothing within 1.5 cm under its middle it tips off downhill. That's why the
  **rubble piles are stairs** of fallen slabs, not ramps: `STEPS` risers of 6 cm (the controller
  scrambles up anything 1.5 to 7.5 cm high) on 17 cm treads, the last tread flush with the upper
  floor, under a ceiling hole over the upper three quarters. It's also why the flooded dip's banks
  are ~15°.
- A drop hole is one-way: the floors are 42 cm apart and a jump reaches 10 cm.
- **The gap** (`r` 0.1 m, ~25 cm wide with its rounded rims) is wider than a running lizard can cross
  without jumping (it would fall more than the 7.5 cm it can scramble back up) and narrower than a
  running jump (27 cm, and landing short pulls up onto the rim). Walking or running into it drops
  into the tube below, which leads back to a rubble pile before the gap.

## The maze

Every way to the finish goes across the gap, down, back up and down again (the user's rule: the
maze must need both floors, up and down at least once, and the gap). Keep it that way when changing
the layout; `tests/tunnels.spec.ts` walks the middle of it.

Upper floor: the start chamber (skylight) east to a fork. North: a dead end with a skylight. South:
a sunny dead-end chamber (skylight, an owl). East along the north tube over **the gap**, to where
the roof has fallen in and the tube ends: the `collapse` hole in front of it is the only way on.
Falling in the gap leads to `under-gap` and back up the `gap` rubble pile to the near side, a
setback. Below the collapse, `under-collapse` runs south, east and back north up the `south` rubble
pile into an alcove off the tubes past the collapse (`north-east`), where a dead end ends in the
`pocket` drop hole and the east tube runs to the last chamber (skylight), whose `last` hole drops
into the tube to the jameo. The `pocket` drop leads to the last tube too. The flooded stretch is a
dead end off the jameo, not a way round.

The way out: from the jameo the `mouth` tube widens and drops into a sea pool (the lizard swims it,
or climbs out onto the rock), opening south onto the cove. `FINISH` is on the cove's beach; across
the water to the south is `ISLET`.

## Creatures

The owls and sharks are `FreeRig`s (`src/render/freeRig.ts`): GLBs from `assets-src/owl.py` and
`whitetip.py` (built with the beach creatures' helpers in `assets-src/rigged.py`: `Builder`,
`curve_loft`, `slab`, `free_rig`, painted in vertex colours) whose bones are unparented joints the
game places part by part, as the heron does. Each has its joints in the armature's extras, unchanged
by the realism pass (PR #61): the owl got fine paired spots, a cinnamon-buff spotted breast, barred
flight and tail feathers and a broad rounded spread wing; the whitetip soft countershading, spots,
gill slits, cat-like eyes, nostril flaps and curved fins.

- **Barn owls** (`owl.ts`, Galapagos barn owl), drawn at `OWL_SIZE` (0.6) of life size: the lizard has grown since the lagoon and should feel a match for one. One sits on a ledge high in the shady side of the
  `south` and `last` skylight shafts (`ROOSTS`, a block in `make_blocks`), head turning after sounds.
  It hears the lizard on the floor under the skylight: running or a jump/landing within 0.9 m, a walk
  only within 0.16 m, standing still never (`HEARING`). A run is faster than halfway from the walk
  to the run speed, and a landing thumps only after 0.18 s in the air (stepping off breakdown
  doesn't). Heard within `REACH` (0.55 m) it stirs (`alert`, leaning out and tracking the sound). A
  walk only stirs it, and it settles back after 1.5 s of quiet; a run, jump or thump in reach makes
  it drop on the spot it last heard, and if the lizard is still within 6.5 cm, it mantles over
  it with wings spread: the run goes `caught` for 2.2 s, then the lizard is put back at the
  checkpoint (where it last changed floors, or the start) and the owl flies back up. A miss leaves it
  on the floor a moment, then it returns and stays deaf a little while. Basking 2 s under an owl
  without it stirring is a goal. While one is stirred the HUD shows "Quiet!", while it drops "Move!".
- **Whitetip reef sharks** (`sharks.ts`): two pups drawn at `SHARK_SIZE` (0.7 of a 0.55 m newborn, about 0.39 m) lying on the sea pool's bed in the mouth,
  tails barely moving. A swimmer within 0.42 m wakes one: it bolts down the channel and out to sea,
  stays away 9 s, and cruises back to its spot. Harmless; startling one is a goal.
- **Sea lions** (`sealions.ts`): a herd on the islet's north beach, the beach stage's own bodies
  (`SeaLionBody` from `sea-lions.glb`: bull, cows, pups) scaled up to real size (`COW_LENGTH`, the
  islet is seen from afar), some lying flat or curled and some propped up, breathing and now and
  then lifting a head. Each lies along the beach's slope
  (pitched nose to tail, rolled flank to flank) and is let down until its lowest skin is 1 cm into
  the sand (`lieDown`): level, they buried an end up to half a metre and held the other in the air.
  Out of reach (past the physics terrain), so no colliders. Scenery for the stage to come.

## Run and goals (`run.ts`)

The clock starts on the first move; standing on the beach at `FINISH` (not swimming) wins; R starts
over. The run tracks the floor the lizard last stood on: landing on the lower floor having left the
upper one by a hole is a drop (by hole name), standing on the upper floor again having walked up is
a climb, landing on the upper floor after being in the air over the gap is a leap (tracked for the
tests and checkpoints, not goals). Reaching the sea is the objective (`TunnelsRun.objective`, its own
box over the goals). Goals (3, few and distinctive like the dunes': the mechanics the
maze needs anyway aren't goals, and no stage has a time goal since the best time already tracks
speed, the user's rules 2026-11-19): bask under all four skylights, bask under an owl
unheard, swim over a sleeping whitetip.

## Vitals: the time pressure

The island's bars (`Vitals`, `createVitalsPanel`) run here too, as the stage's clock. `ClimateSense`
gets no `Cover`; its `sunAt` reads the baked light (`lightAt(...).sun`) at three points along the
back. It starts cold but fed (warmth `VITALS.tunnelsStartWarmth` 0.3, fullness 0.7), so it is
already slowed and not mending, and out of the sun the cold starts taking health after about
25 s; the start's skylight warms it back. There is no food, so fullness only drains (from 0.7,
empty in about five and a half minutes keeping still, under four walking). Air works as on the island
in the flooded stretch. Health at zero from cold, hunger or drowning counts as a catch ("Too cold!",
"Starved!", "Drowned!"): back at the checkpoint with fresh bars (cold again, fed). The bars don't change once home.

Help text is terse, as on the dunes: a three-line intro card, and instead of messages the dunes'
danger banner, "Quiet!" while an owl has heard the lizard and leans out, "Move!" while one drops.
An owl's catch flashes "Caught!".

## Tests (`tests/tunnels.spec.ts`, `tests/helpers/bootTunnels.ts`)

Hooks: `layout()` (with `roosts` and `islet`), `light(x, y, z)`, `floorBelow(x, z, from)`, `run()`
(with `catches` and `checkpoint`), `owls()`, `sharks()`, `restart()`, plus the shared `player`,
`teleport` (with a height, for the upper floor; it also calls the owls back to their ledges, deaf a
moment, so they don't hear the lizard land), `setInput`, `viewFrom`, `advance`. Rapier only answers
ray casts after a step, so advance once before casting. Walking right under a roost is heard, so a
test that walks past one starts clear of it. The tests check the floors join up (each hole's shaft
reaches the lower floor, every riser is climbable, the last tread is flush), the sun reaches each
skylight's floor, a walk into a hole drops, both rubble piles climb, the gap is leapt at a run and
swallows a walk or a plain run, the flooded stretch is swum, the beach is the way out, an owl misses
a still lizard and catches a running one (and the lizard comes back at the checkpoint), a pup
bolts out to sea when swum over, and the shade cools and slows, a skylight warms, food drains and
the cold brings the lizard down (`bootTunnels(page, { vitals: true })`; otherwise the bars are frozen).
