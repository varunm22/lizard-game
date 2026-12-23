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

The ground cover (`shoreFloor.ts`, models in `assets-src/shore.py` -> `shore.glb`, its own random
numbers, laid down after the props, plants and algae so nothing else moves) follows photos of Española:
- Banks of sea-worn basalt boulders where the sand meets the lava on the west shore and the point,
  every size, the big ones first and smaller ones heaped against and up on them, down into the
  shallows. From 2 cm across they're solid (from 5 cm each its own mesh that fades out of the
  camera's way; smaller ones drawn with their tile behind an invisible stand-in). Nothing solid goes
  on the bull's beach, the lek (around the display rocks, sulk and female spots), the birds' point,
  the tide pools, the algae or the start reef: the rival bouts are sensitive to anything in the way
  (a solid stone on the field broke the young male's rock test).
- Rubble thick over the lava (`rubble.ts`): three square patches of ~2000 broken stones each, made
  once and stamped as instances; the vertex shader sets each stone on the ground from a height
  texture and drops the ones a cover texture says aren't there (patchy, none inside anything solid,
  thinning to nothing at the water and up the scrub). All drawn only, about a centimetre high. Near
  the camera every stone, further off only the big ones (a shorter draw range).
- Dried drift weed along the top of the swash, dark pebbles over the sand, dry grey twigs round the
  shrubs; the props' saltbushes drawn as `shore.glb`'s Cryptocarpus (`dress`, same ground, shade and
  base), and more of them and bare grey shrubs at the back and up the west lava and the point.
- Old sea lion wallows dished into the upper beach (`WALLOWS` in layout.ts, none under the cows and
  pups) and the haul-out furrows pressed in a couple of millimetres.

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
  `VITALS.bullHit` (60% of health, user ask 2026-12-22; cause `'sealion'`) and shoves the lizard aside. A charge or warning that ends
  without a hit counts as dodged. He won't charge into his own cows: anything within `COW_SHELTER`
  of a cow (past half her length) is left alone (`sheltered`). A rival male out on his stretch is
  charged before the lizard (`intruders`, `quarry`, even mid-charge). Only when his forebody reaches
  the male (`MAUL_REACH`) is the male routed: the bull lunges and bites for `MAUL_TIME`, the male is
  thrown flat along the bull's heading (`THROWN_SPEED` for `THROWN_TIME`), then flees (`onCharge` →
  `Rivals.rout`, counted in `routs`; the user's ask 2026-12-21: not from metres away as the charge
  starts). While he's after a male there's no "Charge!" banner (`danger` is the lizard's only). Pups come over to a lizard within `PUP_CURIOUS`,
  nudge it (`player.shove`) and go back to their mothers. A nudge wakes the pup's mother: for
  `ALARM_TIME` she sits up and barks, her shelter is off, and the bull comes for the lizard anywhere
  on his stretch or within `ALARM_REACH` of her, from any distance, `ALARM_REACH` further up the sand. The bull's hit and a pup's nudge only count when its forebody
  (head, neck or chest capsules) actually touches the lizard's body (`touching`, skin to skin), not a distance to its middle.
- **Rival males and females** (`rivals.ts`): each an `Npc`, a `PlayerController` + `LizardVisual`
  driven by an `InputState` like the island's iguanas. There is no display button and nothing
  locks the lizard in: the face-off runs on ordinary movement. A male warns a lizard within `WARN`
  of his rock, displaying (`displayNod`, three head-bobs) every 1.8 s, escalating as it holds its
  ground the way real males do (`Npc.level`: bobs, then push-ups too, `displayRear` on
  `LizardModel.rear`, the chest lifted on straightened forelegs; he always faces the lizard, since
  turned side-on it read as bobbing at nothing). Standing still and facing him (`FACE`), the lizard bobs back on its own
  (`Rivals.playerDisplayT`, mirroring his level) from `ANSWER_AFTER` into his display; held still to
  the end it's an exchange, any movement first just cuts it short (nothing counted, no message). An
  exchange escalates his display and counts for the goal (`displaysAnswered`) but never makes him back
  down (the user's ask 2026-12-20). Beaten, he slinks off flat (`Npc.flat`, head
  low) to sulk for `SULK` s, then comes back. The males are drawn at `scale` (young 1, seasoned 1.3, old
  1.75: the user asked for the bigger ones disproportionately big); their physics bodies stay the
  lizard's size, and their drawn bodies are kept clear of the lizard's in code.
  Face-offs are bodies, not a mini-game (`scuffle.ts`, the user's ask 2026-12-21: "organic", the
  normal controls, a goal you can see rather than bars). The goal: be up on a rock's top (`onRock`)
  with its male off it for his `Temper.hold` (young 1.5 s, seasoned 1.8, old 3.5; `Rivals.holdTime`);
  each display rock is sawn off flat (`mesaOf` in props.ts: the mesh clipped at a height and capped
  with one face, sized to a disc of `flat` of its radius: young 0.7, seasoned 0.6, old 0.55), the face
  a little paler (salt and old guano), and that face's outline (`DISPLAY_TOPS`) is exactly what
  counts as on top (user's ask 2026-12-21: make it obvious, part of the rock). A ring fills while that's so and empties when it
  isn't (`BeachHud.claim`, the only HUD). Bodies touching (`meet`: the closest points of the two
  drawn midlines, `TOUCH`) push along the line between them (`shove`): each pushes with weight
  (`Temper.mass`, scale squared) × push × slope (`uphill`, the higher one up to half again) ×
  facing; the winner's surplus must beat the loser's brace, and slides it back (`SHOVE_SPEED`)
  through the real world (`PlayerController.shove`), off ledges and down slopes, topping out at
  `SHOVE_MAX`. Knocks and pushes move each body through a short lag (`FOLLOW`), so a shove builds
  over a few frames. The males' physics bodies are only lizard-sized, so they and the lizard pass
  through each other's (`RIVAL_GROUP`): only the drawn bodies meet (user report 2026-12-21: the two
  physics bodies blocking each other under the drawn ones made the lizard freeze and stutter). The lizard pushes
  walking forward into him (× `vigour(warmth)` × `stamina(fullness)`), and braces standing (`LIZARD_BRACE`). A lunge
  (F, `rearUp`, the males' own move, user ask 2026-12-22; Shift only runs) works with any male within `REAR_NEAR`,
  whatever he's doing (`lungeTarget`; algae in reach goes before a beaten one), or else F is a bite. The prompt that
  says "F to eat" by algae says "F to lunge" while one up for a fight is that near (`lungeFirst`; user ask 2026-12-22). Pressed
  while reeling it still counts for `REAR_BUFFER`. It turns itself up to `REAR_AIM` (10 degrees, user ask) onto the nearest. It rears up (`REAR_TIME`, only
  turning, off balance), then springs forward (`REAR_SPRING` clears a rock's steep foot, `REAR_SPEED`,
  for `REAR_LUNGE_FAR` or at most
  `REAR_LUNGE_TIME`, its speed kept up so the rock's rim doesn't stop it short; right up against him it doesn't spring, or it
  went clean over him; it pulls up on impact, `REAR_STOP`), hitting `REAR_POWER` times as hard and hardly weaker uphill (`REAR_SLOPE`), up to
  `REAR_KNOCK_MAX` by his weight, a bowled male staying down `Temper.down`; hook `rivals().lunge`. One that lands within `LUNGE_REACH` knocks him back (`butt`: less against a
  braced male head on, half again more off balance), with a bounce off a braced heavier one; one
  that misses with a male near leaves it off balance (`MISS_TIME`). A knock eases off at
  `KNOCK_EASE`; at `TUMBLE` or faster the one hit tumbles (`TUMBLE_TIME`: no push or brace, and the
  lizard scrambling: a little steering, no running or lunging). A chasing male's shove never bowls it
  over, and comes again no sooner than `CHASE_REKNOCK`. Caught reared up for his lunge (`gather`, the tell), a male is off balance:
  that's the moment to lunge into him. (An F gape at a male was tried and dropped, 2026-12-22: the
  user found it no fun.) Each male's `TEMPERS` (west to east, easiest first):
  the young male rushes (`RUSH_TIME`, a clumsy shove) then falls back to his rock; the seasoned one
  braces on his top, shoulders a lizard up there with him, rears up (the tell, `GATHER_TIME`, a big
  slow pose) and lunges straight ahead (`LUNGE_TIME`, stopping at his top's rim), off balance after
  (`OFF_TIME`), with a quicker follow-up lunge (`followUp`, 0.6 of the gather) when the lizard is
  still in reach, and short waits between goes (`WAITS`). With the lizard up on his top he scrambles
  straight back up at it at a run, turning on the spot first when it's beside him (walking while
  turning, he only circled it), and lunges again after 0.3 s from 1.4 × `LUNGE_FROM` (user ask
  2026-12-22: he felt as easy as the young male); the old male (mass 3) is a
  wall head on, turns slowly, and fights only a lizard on him or up on his rock (`CHASER_ENGAGE`):
  hanging about below it, after one display he comes off his rock and chases it at a lumbering run
  (`chase`, `CHASE_STRIDE` 0.85 of the lizard's: luring him is easy) until it's `CHASE_LOSE` ahead,
  takes to the water or `CHASE_TIME` passes. Once the lizard doubles back nearer his rock than he is,
  he races home (`RACE_STRIDE` 1.4, user's ask 2026-12-21: running back past him used to win it),
  and up on his top beside it he leans in and shoulders it off. With the lizard up on his rock, a male
  holding it, coming back to it or chasing drops that and fights (`warn`, no chase while it's up
  there; user report 2026-12-21: coming back he used to walk round it for the middle). Any male off his top with the lizard up
  on it goes straight at it (not round it for the middle; the old male at a race), and one up against
  it on his rock's flank (`pressing`, `PRESS_GAP`; not the young male) stops its count like one on top. So the old rock is won by leading
  him down onto the bull's sand:
  the bull comes for him from anywhere on his beat (he swims over, `CHARGE_SPEED` 1.3x, then rears
  within `NOTICE`), charges, and routs him when he reaches him. Off his rock's top, any male
  shoulders his way back up. Scripted players (warm): the young male's rock won in 4 to 12 s; the
  seasoned one's in about 12 s by a player who stays up top facing him and lunges into his rear-up
  (pushing and walking alone don't win it in 30 s); the old male can't be shoved off head on nor
  outrun back to his rock. Caught by the bull he's `routed`: he runs off past the females (`ROUTED_SPOTS`) and stays
  away for the run. A vacant rock is won the same way, up on its top for `HOLD_TIME`; a male who
  comes back for it and is kept off its top as long gives up (`defended`), and up there as
  long while the lizard's off it, takes it back. Winning either of the others says "Rock 1 won!" (or 2) and that the females are around a better one. Only the old male's rock (`OLD_ROCK`, the middle,
  nearest them) brings a female over; two displays to her (`COURTSHIP`, standing still facing her) and she chooses the lizard:
  the run is won. Below `WARM_ENOUGH` (0.5) warmth no display counts (event `'cold'`), and the push
  and lunge are weak (`vigour`, down to 0.4). Hungry, they're weak too (`stamina`: full strength from
  `FED_ENOUGH` 0.5 fullness, down to 0.55 at 0.1; a lunge while hungry pops a small "Hungry" tag over the lizard, `BeachHud.hungry`; no objective hint for it).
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
  Two nests on the point (`nest.ts`, hook `nest()`, `nestParent`), each a clutch of two eggs on the bare
  lava (Galápagos penguins lay two, in cracks, and build nothing). While the penguin that goes to sea is
  away and the lizard is within `WATCH` (never while it's off elsewhere: user report 2026-12-22, the one
  egg was lost before it could get there), a Sally Lightfoot crab (the island's crab model and clips)
  creeps out of the cracks after `WAIT` s for the nearest egg with nobody by it and breaks it after
  `PECK_TIME` s, then comes for another. The lizard up and about within `SCARE` of the crab sends it
  running back; standing within `GUARD` of an egg keeps it off that one. The crab kept off by either, and
  any egg whole when the parent is back: guarded (goal `egg`). Broken eggs are laid again as it next leaves.
  Either cormorant, standing on its rock, takes a gift of drift seaweed (`seaweed.ts`, hooks `seaweed()`,
  `placeSeaweed`): a floating clump of the beach's own algae off the point that the lizard noses along
  (caught on the snout, it goes the way the lizard heads; fronds trail `TRAIL` down, so a swimmer under it
  catches it too). Brought within `GIFT_REACH` of the bird, on any side (it once had to be within 9 cm of one spot on the
  rock's edge, and only one bird took it), it washes in as the bird folds its wings, walks down, takes it in its
  bill, carries it to its nest by the rock and displays over it (`courting`: neck snaking, wings half
  spread) for `DISPLAY_TIME` s, then goes back to what it was doing (goal `gift`). The swimming loops (`SWIM_LOOPS`) keep to open water clear of the point's lava
  (a test samples them); and a bird only swims where there's water under it (`Birds.place` casts
  down past animals and plants): where rock comes up under a swimmer it stands on it, wading in or out.

The display rocks glow (`rockGlow.ts`, the dunes' column and ring): faint amber until it's won, then
bright gold for the rest of the run once claimed (`Rivals.won`). It changes only then, not when its
male is beaten, and claiming a side rock shows no message (the old rock's says a female will come).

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
holding his rock, so it has to eat. A little algae grows on the lava at the waterline in the splash zone: thick round the tide pools, but only a sparse fringe (`EDGE_KEEP`, a quarter of the sites) along the rock's edge to the sea and round the start reef, but most (about 190 more) grow on drowned lava knobs offshore (`REEFS`, tops 7 to 13 cm down, clear of the bull's beat and the penguins' loops) and down the shore ledges, 6.5 to 20 cm under: a proper meal means diving for it, which chills it (hook `algae()`). Up the beach, the cows are
cover from the bull, their pups the risk. On the lek, only the old male's rock brings a female, and
he can't be out-displayed, shoved off head on or outrun back to it: the lizard lures him off it with
his chase and leads him onto the bull's sand. His rock then won and the lizard warm,
the female comes over. The objective's hint follows the chain in a few words, like the island's:
ashore, warm (bask), practise on the young male to the west (the HUD arrow points at his
rock until a rival is beaten), the seasoned one next, then the old male; claim his rock, court her.

## Run and goals (`run.ts`)

ready → running (first move) → caught or home (chosen). Ashore once up on the sand, or past the
waterline on the lava. Down, it comes back where it first came ashore (or on the reef if it never
did), with the rivals and female reset. Goals (4, `GOAL_COUNT`; side goals only. `chosen` is the objective,
and an old saved `chosen` goal counts as it, `OLD_FINISH_GOAL`; coming ashore and claiming a rock
are steps toward it, dropped as goals and ignored if saved, `RETIRED_GOALS`, as are the old swim-with-a-bird goals and bobbing back, knocking a rival off and seeing off a challenger, dropped at the user's ask 2026-12-22): dodge the bull, a pup's
nudge, guard the penguins' eggs from a crab, bring a cormorant seaweed.

## The sea (`Water.toonSeaMaterial`, `src/world/seaLight.ts`)

The beach's sea is its own, in the cel look's style (the user's pick, 2026-12-22). A physically based trial made the sea look better, but it left the cel-shaded trees and animals looking out of place. All of it is shader code, with no textures:

- Depth tints the sea in three flat steps (the thin sheet over the sand, the shallows, the deep).
- The sky's reflection comes in two Fresnel bands towards the horizon.
- Sun glints are hard white flecks off small wind waves (per-pixel normals).
- The foam lace along the wash's leading edge, and a thin trail behind it, are cut out sharp.
- The toon light shades only the swells and ripples, so the fine waves don't speckle its bands.
- The ground (`causticGround`, on the beach only) gets hard-edged caustics under the water, timed by `seaUniforms.uSeaTime` (set in `Water.update`). The outline pass skips them, like everything seen through the surface.
- Under water (`src/world/underwater.ts`, also on the island) the same bands carry on. The surface's underside shows the window onto the sky (within ~49° of straight up) ringed by a bright rim, and past it a mirror of the water in two steps. The fog starts at the camera and thickens in four hard steps (patched into `fog_fragment`, only for fog with `near` 0, so the air's fog stays smooth). A banded dome stands behind it, and hard flickering sun shafts show where the water is over 6 cm deep, on their own rng.

Test: `tests/sea.spec.ts` (draws a frame and checks for shader errors).

## Tests (`tests/beach.spec.ts`, `window.__beach`)

`bootBeach` pauses the sea lions and the rivals unless asked (`{ sealions: true, rivals: true }`) and
freezes the bars unless `vitals`. Hooks: `sealions()`, `placeBull`, `rivals()`, `display()`,
`rivalTo(i, 'retreat' | 'return' | 'routed')`, `placeRival`, `sheltered`, `displayRocks()`, `birds()`, `birdGoals()`, `vitals`/`setVitals`,
`pause`, `shoreZ`, `onBullStretch`, `depth`.
