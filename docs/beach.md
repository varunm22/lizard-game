# Sea lion beach (`?level=beach`)

The last stage: the outer islet, laid out like Española's beaches (Gardner Bay, Punta Suárez). The
lizard is grown now and wears the adult male's breeding colours (the "Christmas iguana": salmon-red
flanks blotched black, a turquoise crest and forelegs, a grey salt-crusted head). It comes in from
the sea, gets past the sea lions on the beach, and wins a display rock and a mate on the lek behind.
Won, the end screen sends it on (C) to the dunes, where its young hatch.

## Layout (`src/beach/layout.ts`)

A 12 m square, sea to the north (-z). North to south: open sea and a lava reef just awash where the
lizard starts (`START`), a heap whose blocky talus runs out `REEF_SKIRT` (50 cm) to the sea floor; the white coral-sand beach (`shoreZ`), its waterline patrolled by the bull
(`BULL_BEAT`, `onBullStretch`), cows and pups lying above it (`COWS`, `PUPS`); the low lava field
(`fieldZ`) with the three display rocks (`DISPLAY_ROCKS`, tops 5 cm up, low enough to climb straight
onto), the rivals' sulking spots and the females at its back. West a rocky lava shore (`westX`),
east a lava point (`pointX`) with tide pools, where the penguins and cormorants stand. The terrain
uses `CELLS` 384 like the lagoon; `OCEAN_X0` is -12 so the shore code treats the whole stage as sea.

The lava is Española's old jointed basalt, not smooth flows: `lavaBlocks` cracks it into slabs
about 24 cm across (`joints`, a jittered grid of block centres) standing up to 2.2 cm proud and
tilted each its own way, sloping into the joints so the ground stays continuous, with finer
fractures across them; the detail fades out past the walls (`detail`). `beachColour` gives each block
its own grey (some rusty brown), weathers its high side grey, darkens the joints (sand-filled near the
beach), adds a salt crust a hand above the waterline, grey-white lichen on the field and guano under
the birds, and keeps a crisp edge where rock meets sand. The sand has swash lines, flipper-printed
haul-out tracks up from the sea to each cow (`tracks`), lava grit by the rock, and ripples under the
water (height and colour). The rise behind the field is dusty scrub. Props add rounded shore boulders
(their own random stream, `SEED + 11`, so nothing else moves) and drawn-only cobble drifts on the sand
along the lava's edge.

## Creatures

- **Sea lions** (`sealions.ts`, `sealionBody.ts`, model `assets-src/sea_lions.py`): three rigs in
  one GLB (cow 0.30 m, bull 0.44 m, pup 0.17 m: a fifth of real size, the tortoise's convention),
  built front-heavy like the real animal (girth in the chest and shoulders, a long thick neck, slim
  hips), with whisker pads and whiskers, long leathery fore-flippers with digit ridges, five-toed
  scalloped hind flippers, and the coat painted in vertex colours (countershaded, mottled, dark eye
  rings and nose). A free rig (`render/freePose.ts`) posed each frame from a few numbers: `lift`
  (lying to propped up), `gait` (walking), `swim` (fore-flippers beating), `look`, `nod`, `jaw`,
  `curl` (lying in a crescent). Propped up, the hindquarters and belly stay on the sand and the
  body rises steeply through the chest onto straight fore-flippers, the hind flippers splayed (the
  spine turns add up down the chain, so a big turn low down lifts the whole body off the sand like
  a plank; the spine-to-chest weights blend over a long stretch so the back curves rather than
  kinks). Walking, a sea lion is up on all four flippers, the hind ones turned forward under the
  hips, the body swaying side to side with each step and the neck swinging against it. Charging,
  the bull gallops (`run`, 0..1): a transverse gallop with the hind flippers landing together and
  the fore-flippers just out of step, the spine arching (hind feet swung under the belly) and
  extending (fore-flippers reaching out) each bound, the whole body rising and falling, stretched
  out low with the neck reaching forward and the head bobbing up and down. Swimming, the
  fore-flippers fly: a power stroke down and back that ends pressed to the sides (`POWER` of
  `STROKE_TIME`), a glide, then a recovery out to the sides; the hind flippers trail together as a
  rudder, and `bend` curves the body round a turn from hips to head. `beat` is the stroke's pulse. Ashore each lies along the slope under it (`SeaLion.tilt`, level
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
  `CHARGE_TIME` 6 s at most). Once charging the lizard he's committed: he follows it off his stretch, up to `OVERRUN` past `BULL_STRETCH`, and gives up only on a hit, at `CHARGE_TIME`, or when it's `GIVE_UP` away or in the water, so walking away gets it caught and only running (0.6 m/s against his 0.42) or swimming escapes. His muzzle within `HIT_REACH` (a snapping lunge) takes
  `VITALS.bullHit` (cause `'sealion'`) and shoves the lizard aside. A charge or warning that ends
  without a hit counts as dodged. He won't charge into his own cows: anything within `COW_SHELTER`
  of a cow (past half her length) is left alone (`sheltered`). A rival male out on his stretch is
  charged before the lizard (`intruders`, `quarry`, even mid-charge), and the charge routs him
  (`onCharge` → `Rivals.rout`, counted in `routs`). Pups come over to a lizard within `PUP_CURIOUS`,
  nudge it (`player.shove`) and go back to their mothers. A nudge wakes the pup's mother: for
  `ALARM_TIME` she sits up and barks, her shelter is off, and the bull comes for the lizard anywhere
  on his stretch or within `ALARM_REACH` of her, from any distance, `ALARM_REACH` further up the sand. The bull's hit and a pup's nudge only count when its forebody
  (head, neck or chest capsules) actually touches the lizard's body (`touching`, skin to skin), not a distance to its middle.
- **Rival males and females** (`rivals.ts`): each an `Npc`, a `PlayerController` + `LizardVisual`
  driven by an `InputState` like the island's iguanas. There is no display button and nothing
  locks the lizard in: the face-off runs on ordinary movement. A male warns a lizard within `WARN`
  of his rock, displaying (`displayNod`, three head-bobs) every 1.8 s, escalating as it holds its
  ground the way real males do (`Npc.level`: bobs, then push-ups too, `displayRear` on
  `LizardModel.rear`, the chest lifted on straightened forelegs; then turned side-on while he
  displays). Standing still and facing him (`FACE`), the lizard bobs back on its own
  (`Rivals.playerDisplayT`, mirroring his level) from `ANSWER_AFTER` into his display; held still to
  the end it's an exchange, any movement first a flinch (event `'flinched'`, nothing counted). After
  `backDown` exchanges (2 young, 4 seasoned, never the old male) he slinks off flat (`Npc.flat`, head
  low) to sulk for `SULK` s, then comes back. Walking on into him, facing him, within `CONTACT` starts
  a shoving match: head to head, both moved by `carry` (the lizard's forward step goes into the
  match instead); he surges (`SURGE`) and eases (`EASE`); walking on pushes `PLAYER_PUSH`, and a
  lunge (run pressed, only counted while he eases) adds `BUTT`, both times `vigour(warmth)`. `WIN`
  either way ends it, pushed back he butts the lizard off (`bump`); and not pushing on for
  `YIELD_TIME` or turning `YIELD_TURN` off him is giving in (event `'yielded'`, a loss, his rock his).
  A male touching a lizard that isn't pushing back (it stood still, or he caught it up) butts it
  aside (`contact`, `bump`), never a match. The old
  male (push 2.4) can't be shoved: after one display he comes off his rock and chases the lizard at a
  walk (`chase`, `CHASE_PACE`) until it's `CHASE_LOSE` ahead, takes to the water or `CHASE_TIME`
  passes. Charged by the bull he's `routed`: he runs off past the females (`ROUTED_SPOTS`) and stays
  away for the run. Standing on a vacant rock for `CLAIM_TIME` claims it; seeing off the male who
  comes back for it counts as `defended` (a goal). Only the old male's rock (`OLD_ROCK`, the middle,
  nearest them) brings a female over; two displays to her (`COURTSHIP`, standing still facing her) and she chooses the lizard:
  the run is won. Below `WARM_ENOUGH` (0.5) warmth no display counts (event `'cold'`), and the shove
  is weak (`vigour`, down to 0.4).
- **Seabirds** (`birds.ts`, `assets-src/penguin.py`, `assets-src/cormorant.py`; each body is one
  piece lofted tail to bill along a curve, `rigged.curve_loft`, painted in vertex colours: the
  penguin's thin white face line, collar, chest band and speckles; the cormorant's scaled brown
  back, ragged stub wings, turquoise eye and hooked bill; the drying cormorant holds its wings
  straight out from the shoulders, `WING_REST`): Galápagos penguins
  (one standing, two swimming loops low in the water, head up) and flightless cormorants (one holding
  its stubby wings out to dry). One of each goes to sea and back (`Trip`, `TRIPS`), the way its
  species does: down to the water's edge or the top of a drop to it (`plan`), the penguin waddling
  and hopping in headfirst, the cormorant leaning out and sliding in breast first. At sea they swim
  an oval kept clear of rock, meandering off it in long smooth curves where the water's open
  (`room` is judged ahead, so they ease back before rock comes under them), heading, banking into
  their turns (`bank`) and climbing (`climb`) from how they actually move. The penguin dives now and
  then; the cormorant forages, mostly under water (8 s dives with a few seconds' breather between,
  each started with a leap up and over headfirst, `plunge`), its neck leading into its turns. At the surface it rides low, back awash, neck up in
  an S, kicking with both feet together, wings folded. Under water the cormorant zooms: burst-and-glide
  strokes of both feet together (a quick stroke back, a glide with the feet stretched behind, a recovery;
  after the great cormorant's 1.6 Hz cycle, J Exp Biol 207:2101), surging with each, the body a little
  nose down, neck and head stretched in line, swinging side to side where the water's open. Penguins
  paddle their feet one then the other at the surface and fly with their flippers under it, feet back
  against the tail. Back, the penguin leaps out onto the rock and
  lands on its feet; the cormorant scrambles out with its wings half open and holds them out to dry.
  Each bird is solid where it's thick (`SolidBody.fitted`: body and head, and a cormorant's neck; wings,
  flippers, feet and tail left out), moved each step; `pushAnimalsOff` runs before the lizard steps.
Hook `birdTrips()`.
  The penguin that goes to sea has a nest (`nest.ts`, hook `nest()`, `nestParent`): one egg on the bare
  lava behind its feet (Galápagos penguins lay in cracks and build nothing). While it's away a Sally
  Lightfoot crab (the island's crab model and clips) creeps out of the cracks after `WAIT` s and
  pecks at the egg, breaking it after `PECK_TIME` s at it. The lizard up and about within `SCARE` of the
  crab sends it running back; standing within `GUARD` of the egg keeps it off. Whole when the parent
  is back, after the crab came for it: guarded (goal `egg`). The drying cormorant takes a gift of drift
  seaweed (`seaweed.ts`, hooks `seaweed()`, `placeSeaweed`): a floating clump of the beach's own algae
  off the point that the lizard noses along (caught on the snout, it goes the way the lizard heads;
  fronds trail `TRAIL` down, so a swimmer under it catches it too). Brought within `GIFT_REACH` of the
  cormorant and `EDGE_REACH` of the rock's edge, the bird folds its wings, walks down, takes it in its
  bill, carries it to its nest by the rock and displays over it (`courting`: neck snaking, wings half
  spread) for `DISPLAY_TIME` s, then dries its wings again (goal `gift`). The swimming loops (`SWIM_LOOPS`) keep to open water clear of the point's lava
  (a test samples them); and a bird only swims where there's water under it (`Birds.place` casts
  down past animals and plants): where rock comes up under a swimmer it stands on it, wading in or out.

Creatures are posed only within a few metres of the camera; the rivals and females go to
`lowDetail` past 1.5 m. None of that touches the simulation.

## Breeding colours

`assets-src/breeding_skin.py` paints `src/assets/iguana-breeding.jpg`, a second skin in the lizard
atlas's layout; `breeding.ts` swaps it onto a model's (cloned) materials and recolours the crest's
vertex colours turquoise. `lizard.glb` is unchanged.

## The puzzle

The objective (`BeachRun.objective`, the shared box from `src/objective.ts`) is to be chosen by a
female; its hint follows the steps. The bars push the order, as the tunnels' cold start does: the
lizard starts on the reef at the usual 70% warmth, but the swim in (water chills 3.6%/s) lands it at
about a quarter to a third, too cold to court, so it must bask on the black lava first. It starts at
35% fullness (`VITALS.beachStartFullness`, and again after going down): a breeding male has fasted
holding his rock, so it eats the algae on the lava at the waterline (about 100 patches, most in the splash zone and round the tide pools and the reef, so it can graze without standing in the chilling water; hook `algae()`). Up the beach, the cows are
cover from the bull, their pups the risk. On the lek, only the old male's rock brings a female, and
he can't be out-displayed or shoved: the lizard lets him chase it down onto the bull's stretch, and
the bull charges him off. His rock then claimed and the lizard warm, the female comes over.

## Run and goals (`run.ts`)

ready → running (first move) → caught or home (chosen). Ashore once up on the sand, or past the
waterline on the lava. Down, it comes back where it first came ashore (or on the reef if it never
did), with the rivals and female reset. Goals (7, `GOAL_COUNT`; side goals only. `chosen` is the objective,
and an old saved `chosen` goal counts as it, `OLD_FINISH_GOAL`; coming ashore and claiming a rock
are steps toward it, dropped as goals and ignored if saved, `RETIRED_GOALS`, as are the old swim-with-a-bird goals): dodge the bull, a pup's
nudge, guard a penguin's egg from a crab, bring a cormorant seaweed, out-display a rival, win a shove, see off a
challenger.

## Tests (`tests/beach.spec.ts`, `window.__beach`)

`bootBeach` pauses the sea lions and the rivals unless asked (`{ sealions: true, rivals: true }`) and
freezes the bars unless `vitals`. Hooks: `sealions()`, `placeBull`, `rivals()`, `display()`,
`rivalTo(i, 'retreat' | 'return' | 'routed')`, `placeRival`, `sheltered`, `displayRocks()`, `birds()`, `birdGoals()`, `vitals`/`setVitals`,
`pause`, `shoreZ`, `onBullStretch`, `depth`.
