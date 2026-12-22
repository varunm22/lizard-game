# Sea lion beach (`?level=beach`)

The last stage: the outer islet, laid out like Española's beaches (Gardner Bay, Punta Suárez). The
lizard is grown now and wears the adult male's breeding colours (the "Christmas iguana": salmon-red
flanks blotched black, a turquoise crest and forelegs, a grey salt-crusted head). It comes in from
the sea, gets past the sea lions on the beach, and wins a display rock and a mate on the lek behind.
Won, the end screen sends it on (C) to the dunes, where its young hatch.

## Layout (`src/beach/layout.ts`)

A 12 m square, sea to the north (-z). North to south: open sea and a lava reef just awash where the
lizard starts (`START`); the white coral-sand beach (`shoreZ`), its waterline patrolled by the bull
(`BULL_BEAT`, `onBullStretch`), cows and pups lying above it (`COWS`, `PUPS`); the low lava field
(`fieldZ`) with the three display rocks (`DISPLAY_ROCKS`, tops 5 cm up, low enough to climb straight
onto), the rivals' sulking spots and the females at its back. West a rocky lava shore (`westX`),
east a lava point (`pointX`) with tide pools, where the penguins and cormorants stand. The terrain
uses `CELLS` 384 like the lagoon; `OCEAN_X0` is -12 so the shore code treats the whole stage as sea.

## Creatures

- **Sea lions** (`sealions.ts`, `sealionBody.ts`, model `assets-src/sea_lions.py`): three rigs in
  one GLB (cow 0.30 m, bull 0.44 m, pup 0.17 m: a fifth of real size, the tortoise's convention). A
  free rig (`render/freePose.ts`) posed each frame from a few numbers: `lift` (lying to propped up),
  `gait` (galumphing, the hind flippers turned forward), `swim` (fore-flippers beating), `look`,
  `nod`, `jaw`. Propped up, the hindquarters and belly stay on the sand and the body curves up
  through the chest (the spine turns add up down the chain, so a big turn low down lifts the whole
  body off the sand like a plank). Ashore each lies along the slope under it (`SeaLion.tilt`, level
  afloat). Its solid body is one capsule across the trunk per slice, rump to head, fitted at load to
  the mesh's trunk vertices (`fitParts`, flippers left out) and moved each step to where the pose put
  that slice (`partAt`); all on one kinematic body in `ANIMAL_GROUP`, like every creature's `SolidBody` (solid; the lizard can climb on).
  `player.shove` looks past every collider on the pusher's body. Hook `sealions().cows[].gaps`.
  The bull swims his beat 1.2 m off the waterline (about 17 cm deep; nearer in there's too little
  water to dive). He plays under water (`SeaLion.play`, `swimAttitude`): weaving, darting
  (`DART_TIME`, every third dart a barrel roll), banking into turns, pitching with his climb, and
  surfacing every `DIVE_TIME` to breathe for `BREATH_TIME`. `under` blends floating to swimming deep.
  A lizard on his stretch within `NOTICE` gets a
  rear-and-bark (`REAR_TIME`, HUD "watched") then a charge (`CHARGE_SPEED`, slow to turn,
  `CHARGE_TIME` at most, never past `BULL_STRETCH` up the sand). His muzzle within `HIT_REACH` takes
  `VITALS.bullHit` (cause `'sealion'`) and shoves the lizard aside. A charge or warning that ends
  without a hit counts as dodged. Pups come over to a lizard within `PUP_CURIOUS`, nudge it
  (`player.shove`) and go back to their mothers. The bull's hit and a pup's nudge only count when its forebody
  (head, neck or chest capsules) actually touches the lizard's body (`touching`, skin to skin), not a distance to its middle.
- **Rival males and females** (`rivals.ts`): each an `Npc`, a `PlayerController` + `LizardVisual`
  driven by an `InputState` like the island's iguanas. A male warns a lizard within `WARN` of his
  rock, displaying (`displayNod`, three head-bobs) every 1.8 s; a display back (B, gamepad Y) within
  `ANSWER` counts an exchange; after `backDown` exchanges (2 young, 4 seasoned, never the old male)
  he retreats to sulk for `SULK` s, then comes back. Within `CONTACT` it's a shoving match: both are
  locked head to head and moved by `carry`, the run holds the lizard's input (`BeachRun.held`); he
  surges (`SURGE`) and eases (`EASE`); holding forward pushes `PLAYER_PUSH`, and a butt (Space, only
  counted while he eases) adds `BUTT`. `WIN` either way ends it. Standing on a vacant rock for
  `CLAIM_TIME` claims it; seeing off the male who comes back for it counts as `defended` and brings
  the nearest female over; two displays to her (`COURTSHIP`) and she chooses the lizard: the run is won.
- **Seabirds** (`birds.ts`, `assets-src/penguin.py`, `assets-src/cormorant.py`): Galápagos penguins
  (one standing, two swimming loops low in the water, head up) and flightless cormorants (one holding
  its stubby wings out to dry). One of each goes to sea and back (`Trip`, `TRIPS`), the way its
  species does: down to the water's edge or the top of a drop to it (`plan`), the penguin waddling
  and hopping in headfirst, the cormorant leaning out and sliding in breast first. At sea they swim
  an oval kept clear of rock and dive now and then; the cormorant rides low, back awash, neck up in
  an S, kicking with both feet together, wings folded. Under water the cormorant zooms: burst-and-glide
  strokes of both feet together (a quick stroke back, a glide with the feet stretched behind, a recovery;
  after the great cormorant's 1.6 Hz cycle, J Exp Biol 207:2101), surging with each, the body a little
  nose down, neck and head stretched in line, swinging side to side where the water's open. Penguins
  paddle their feet one then the other at the surface and fly with their flippers under it, feet back
  against the tail. Back, the penguin leaps out onto the rock and
  lands on its feet; the cormorant scrambles out with its wings half open and holds them out to dry.
  Each bird is solid where it's thick (`SolidBody.fitted`: body and head, and a cormorant's neck; wings,
  flippers, feet and tail left out), moved each step; `pushAnimalsOff` runs before the lizard steps.
  Hook `birdTrips()`. Swimming within `WITH` of a swimming bird
  ticks its goal. The swimming loops (`SWIM_LOOPS`) keep to open water clear of the point's lava
  (a test samples them); and a bird only swims where there's water under it (`Birds.place` casts
  down past animals and plants): where rock comes up under a swimmer it stands on it, wading in or out.

Creatures are posed only within a few metres of the camera; the rivals and females go to
`lowDetail` past 1.5 m. None of that touches the simulation.

## Breeding colours

`assets-src/breeding_skin.py` paints `src/assets/iguana-breeding.jpg`, a second skin in the lizard
atlas's layout; `breeding.ts` swaps it onto a model's (cloned) materials and recolours the crest's
vertex colours turquoise. `lizard.glb` is unchanged.

## Run and goals (`run.ts`)

ready → running (first move) → caught or home (chosen). Down, it comes back where it first came
ashore (or on the reef if it never did), with the rivals and female reset. Goals (10, `GOAL_COUNT`):
ashore, dodge the bull, a pup's nudge, swim with a penguin, swim beside a cormorant, out-display a
rival, win a shove, claim a rock, see off a challenger, be chosen.

## Realistic look trial (`src/render/realLook.ts`)

A switch (V, the button under Select, or `?look=water` / `?look=real`) stepping through the cel look, still the default; the cel look with the new sea (`water`); and a trial realistic one. The user (2026-12-22) liked the realistic sea, but found trunks and animals out of place in it, hence the cel-styled sea. Nothing is downloaded for it; it is all shader code:

- A gradient sky dome with a sun, rendered once into a blurred environment map (PMREM) that lights and reflects in everything. Far things fade into the colour of the sky behind them (`hazeFog`), not one flat fog colour.
- Every toon material gets a `MeshStandardMaterial` twin with the same colour, texture and shader patches, swapped in while the look is on. Each frame the twins copy colour, opacity and visibility from the originals, so game code never needs to know which look is showing. Meshes added later are picked up the next frame.
- Twins darken and gloss where the wash wets them and get caustics under the water. The ground (`LookSwitch.ground`) also gets sand grain, and its albedo drops to 0.8 (the cel colours are pale for the bright band).
- The sea (`Water.realMaterial`): glossy, with wind-wave and chop normals per pixel, absorption by depth, Fresnel opacity, and foam lace along the wash's leading edge. Swells and ripples are shared with the cel sea.
- The cel-styled sea (`Water.toonSeaMaterial`, look `water`): the same features in hard-edged bands under the cel renderer. Depth tints it in three flat steps, the sky's reflection comes in two Fresnel bands, sun glints are hard flecks and the foam lace is cut sharp. The toon light shades only the swells and ripples, so the fine waves don't speckle its bands. The ground (`LookSwitch.toonGround`) gets hard-edged caustics. Nothing else changes.
- The realistic look draws straight to the canvas with neutral tone mapping, skipping the outline pass. The button shows the frame rate of the look that is showing.

Test: `tests/look.spec.ts` (hooks `setLook`, `renderStats`).

## Tests (`tests/beach.spec.ts`, `window.__beach`)

`bootBeach` pauses the sea lions and the rivals unless asked (`{ sealions: true, rivals: true }`) and
freezes the bars unless `vitals`. Hooks: `sealions()`, `placeBull`, `rivals()`, `display()`,
`rivalTo(i, 'retreat' | 'return')`, `displayRocks()`, `birds()`, `birdGoals()`, `vitals`/`setVitals`,
`pause`, `shoreZ`, `onBullStretch`, `depth`.
