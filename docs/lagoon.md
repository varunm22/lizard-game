# Mangrove lagoon (`?level=lagoon`)

The third stage, opened with `?level=lagoon` or from the "Select stage" picker (`src/stageSelect.ts`;
the still is `src/assets/stages/lagoon.jpg`). It's area 3 of the progression plan: a sheltered
lagoon behind the lava, like Elizabeth Bay or Black Turtle Cove, walled by red mangroves. The lizard
starts on the colony's lava coast in the west and has to reach the lava field across a tidal channel
in the east, past lava herons (*Butorides sundevalli*) stalking the shallows. The gate is a chain:
clear the drift wrack damming the log pool's creek so the pool drains; shove the driftwood log, stuck
by its keel at the pool's rim, loose; the creek carries it into the channel's ebb, where it catches
(on the wrack, which has drifted down and racked up on a drowned snag, or wedged where the channel
narrows) and lies across as a bridge.
Everything lives in `src/lagoon/`; it reuses the dunes' run pieces (`GroundProbe`, `Markers`, the run
HUD with the stage's own words, `HudText`) and the shared player, camera and water unchanged.

The plan's "high tide floats the log" is an **ebb current** here instead: a tide would mean a moving
`WATER_Y`, which every system reads as a constant. The current is `current(x, z)` in `layout.ts`.

## Wiring

- `src/level.ts` knows `'lagoon'`; `terrainHeight` and the ground colours dispatch to
  `lagoonHeight`/`lagoonColour` (`src/world/terrain.ts`, a 12 m square). The sea test `inOcean` is
  off here (`OCEAN_X0` in `shore.ts`), and `water.ts` has a lagoon sheet (tea-green, a calmer wash)
  with its depth tint over the whole square.
- `src/lagoon/main.ts` is the level's main, built like the dunes': fixed-step loop, `?test`
  driving, `advance`/`frame`. Hooks are `window.__lagoon` (`LagoonTestHooks` in
  `src/debug/testHooks.ts`, built in `createLagoonHooks.ts`).
- Step order per physics tick: run (start, catch, safe point, finish, goals), herons, wrack, pods, log (both
  shoved if the lizard moves forward into them), sharks and rays (which read the lizard through the run's
  `prey`, like the herons), the current carrying a swimming lizard (`player.carry`), player, Rapier.
  Herons and swimmers use seeded `rng`.

## Layout (`layout.ts`)

West to east: the lava coast (`westCoastX`), a basin a few centimetres to a hand deep (flats where
herons wade, a pale sand bar, mud hummocks under mangrove stands, lava knobs to bask on, deeper
`POOLS`), then the channel along the foot of a lava flow, then the lava field. The channel's middle
line and half-width are `channelX(z)`/`channelHalf(z)`, narrowest at `JAM_Z`; its west bank is mud
(`BANK_TOP`), its east bank a lava face up to `SHELF_TOP`, too high to climb out onto from the water
(the controller climbs at most 7.5 cm above its feet, and swimming feet are 3 cm under). It's 30 cm
deep and wider than a jump. `CURRENT` runs south, faster through the narrows; once the wrack dam is
cleared (`CREEK_FLOW.open`, 0 to 1) the log pool drains toward its `CREEK`, east down it, and on out
into the channel a way (`CREEK_JET`) before the ebb turns it. The log pool (`rim`) has a flat floor
deep enough to float the log and its keel. Above the narrows a lava knob juts out from the east bank
(`eastEdge`) over the drowned snag's foot (`SNAG`, on a rubble bar), and upstream across from it the
west bank builds out as a mud spit just out of the water (`westEdge`), so a log caught there lies
from mud to lava. `SAFE_POINTS[0]` is a nook among three old mangroves (the
first stand). `HERON_HAUNTS` are each heron's spots: wadeable, clear of roots and rocks (the load
test checks each with the `wadeable` hook; re-check after moving props). `props.ts` keeps the first
three herons' spots clear as it scatters; herons 3 to 5 were placed in the clearings that leaves, so
adding them didn't move a prop or change the scatter's random draws.

## Props (`props.ts`, models in `assets-src/lagoon.py`)

Red mangroves (three sizes) stand on the hummocks and along the channel's west bank (`FRINGE`, with
gaps at the creek and the jam landing). Each has a trunk cylinder and capsules along its prop roots,
all `PLANT_STEM_GROUP`: they stop the lizard and the log and block a heron's view, but aren't ground
and the camera sees through them. Saplings in the shallows, black mangroves with their breathing
roots, propagules, stranded driftwood, rocks and lava cactus fill it out; more mangroves outside the
walls are drawn only. Red mangroves are instanced per kind; their `Mangrove` records (`reach`)
drive the herons' tangle and wading rules.

The mangroves' crowns (realism pass, PR #61) are soft leafy masses: `foliage` in
`assets-src/lagoon.py` lays props.py's `clump`s (lit as one mass from the crown's middle) where the
old faceted blobs were and breaks their skin up with single leaves. The clumps' places still come
from the shared generator and each old blob's 32 draws are skipped (`skip_blob`), so every tree's
roots, and so the colliders, stayed exactly as they were; the crowns' own shapes and leaves draw
from a generator per tree. The golden ray has pointed, swept-back wings with a concave trailing
edge, a raised head with the two-lobed cow nose under it, pelvic fins and a small dorsal fin.

The crowns also have a low skirt (`skirt` in `lagoon.py`, nature-realism pass, 2026-12): five to seven
branches lean out from the trunk and droop to about a third of the tree's height, leafy along their
outer part, with thin aerial roots hanging from them, so a stand reads as the dome of green down to
the roots that photos of the Galapagos lagoons show, not a crown on stilts. It is drawn only and
comes from each crown's own generator: the trunks, roots, extras and colliders are unchanged. Bark
and roots are greyer, as in the photos.

## Ground cover (`floor.ts`, models in `assets-src/lagoon_floor.py`)

Checked against iNaturalist photos of Galapagos red mangrove lagoons (2026-12), and laid down after
every other prop from its own random numbers (`SEED` 151), so nothing else moves:

- Under the mangroves (`canopy`: near red and black mangroves and under the forest at the north
  and south edges) the mud is hidden under their leaf mat: elliptic, blunt leaves, mostly dried
  grey and grey-brown, fresh yellow and orange now and then, a few green; cheap oval leaves fill it
  in close up. Twigs among them, a wrack line of leaves, twigs and shell where the hummocks meet the
  water, and red mangrove seedlings (two or three leaf pairs) at the stands' edges. The ground's
  colour is darkened under the mat (`dampUnderLeaves`).
- Fiddler crab burrows in colonies on the open mud and the bar (a hole, its collar and the feeding
  pellets), horn snails, shells and the bar's coarse shell sand (`sandAt` reads the ground's paint).
- In the shallows: clumps of dark olive algal mat, squashed to stay under the water (`below`), and
  sunk leaves going black near the trees. The open bed is painted paler sand (`lagoonColour`), mud
  toward the stands.
- On the lava: rubble fields between stretches of bare pahoehoe, a cobble beach along the waterline,
  filmed cobbles rolled out onto the bed, grit. Stones of 3 cm radius or more out of the water are
  solid (`obstacles`, kind `rock`, drawn in the merged tiles with an empty mesh); nothing solid goes
  in the log's pool, the creek, the channel or the field's lip, on a heron's spot, the start, the
  finish, the safe point or an algae patch.

Everything is merged per tile and drawn only near the camera (`update`): 1.5 m tiles within 3.4 m,
the fine pieces in 1 m tiles within 1.8 m. This replaced the flat instanced leaves and painted
burrow discs that `props.ts` used to lay.

## Herons (`herons.ts`, `heronBody.ts`, model in `assets-src/heron.py`)

The model (realism pass, PR #61): a stocky, hunched heron painted in vertex colours with the
shared helpers in `assets-src/rigged.py` (a deep breast lofted with `curve_loft`, folded wings and
tail as `slab`s with pale-fringed coverts and silvery scapular plumes, a thick ruffled neck with a
streaked throat, a shaggy crest of loose feathers, yellow lores, a two-tone bill, scaled orange
legs). The joints are where they were, so the poses and reach are unchanged; it waits with its head
drawn down (`POSE.rest`) rather than with the neck up.

Six of them, tuning in `HERON`. A heron waits at a spot, head turning, and moves to its next spot
every 14 to 24 s. It sees the lizard within 2.6 m and ±115° of its bill if nothing solid is between
(roots and trunks included); after 0.4 s of seeing it (sooner if it moves or is near, slower if it
holds still beyond 1.4 m) it stalks it crouched, wading no deeper than 7 cm, never into a red
mangrove's roots, the channel or 2.5 m from its spot. Within 20 cm of its shoulders it draws its neck
back for 0.25 s and stabs (0.075 s) at where the lizard will be, the body lunging up to 3.5 cm after
the bill; the bill tip within 4 cm of the snout, middle or hips is a hit, which takes
`VITALS.heronHit` (40%) of the lizard's health and throws it aside (`Wounds.strike`). The heron then
recovers and, if it still sees the lizard, stalks again; only the stab that takes the last of its
health leaves the lizard in the heron's bill (`hold`). A heron that isn't
stalking yet strikes all the same at a lizard that comes within 22 cm in view (`ambush`), after only
a 0.1 s beat: a lizard swimming slowly past in the shallows gets speared with no stalking warning.
The lizard is out of reach in a tangle (within 85% of an old mangrove's root reach) or swimming over
water deeper than 11 cm (`hidden()`). A heron keeps track of a lizard it can't see: it remembers
where it last saw it and how it was going (`last`, `lastVel`), stalks on to where it should be by now
(up to 1.5 s on), and looks round there; only 5 s without a sight, or 8 s out of reach, ends the hunt.
`onLose` says which, for the goals. Having lost it, the heron stays where it is for 8 s on the alert
(`alert`), crouched and facing where the lizard went, and takes up the hunt three times as fast at a
glimpse of it.

Stalking is slow and careful (`GAIT.stalk`): one foot rises quickly and comes down slowly over 0.6 s
while the body glides on, then both feet stand still a 0.3 s beat while the body all but stops,
averaging 7.5 cm/s. Each foot reaches as far ahead as the body will have gone by the time it's down,
and half a step more. The head is held still in the world as the body moves under it
(`steadyHead`), easing back to the stalking pose. Walking between spots steps the same way without
the pauses. The body rides on the lower planted foot, not on the lifted one, so it doesn't bob or rise
onto a log. A foot that would come down on driftwood or a stone (over `STEP_OVER` above the bed) goes
down on the bed just beyond or short of it instead. Something in its way (deeper water, roots, a rock)
is gone round: `walkTo` tries headings up to 1.6 rad either side, a stride ahead, keeping to the side
it last went round (`detour`). A heron whose body can't go forward this step (`advanced` false) only
keeps its feet under it, so it never stands with its feet stepped out ahead of a body held back.

The model has no clips: all bones are unparented and posed each frame. The body leans and crouches,
the neck is a curve from the shoulders to wherever the head is put, the bill turns to the lizard,
and each leg reaches its planted foot with an exact two-bone solve, the ankle bending backward. That
foot IK is for this drawn NPC only; the player still has none. The simulation decides the head's
position and the bill tip from the stance alone (`billTip`), so posing never feeds back into the hunt.

## The drift log (`driftLog.ts`)

A forked red mangrove limb, bleached and barkless, with a waterlogged prop-root stub (the keel). It's
a real dynamic Rapier body: capsule colliders from the model's `segments`, the keel denser than the
water. Each step adds buoyancy and linear plus quadratic drag per sample along each collider,
relative to `current()`, so it floats, drifts, grounds and snags on its branches by itself. The
lizard isn't in its solver groups: it shoves it only through `shove` (snout within 3 cm of a limb,
seen from above, within 6 cm up or down; a sinking swimmer passes under, so tilt up), weighs on it
where it stands (`RIDER_WEIGHT`), and rides it by following its pose (`player.carry`).

It starts `aground`: a fixed body at `LOG_START`, its keel root stuck in the mud at the pool's west
rim. Until the wrack is cleared (`canLoosen`) the dammed pool is too still to float it: shoves don't
count, only add to `heldShoves`, and past 0.6 s of them the objective hint points to the dam. Shoved for `WORK_LOOSE` (0.4 s) in all it turns dynamic and floats (`onAfloat`); the drain then
carries it to the creek. Touching a racked wrack piece's upper half (`Wrack.hooks`), it hooks on: a
ball joint at that point, so the current swings it round on it. Still for 1.2 s with its main limb's
ends within 0.35 of the west bank and of the lava face (`acrossChannel`, `eastEdge`), it's `jammed`:
fixed for good, a bridge. Swept past the south edge it's lost and another floats in the pool. `R`
puts it back stuck in its pool.

## The drift wrack (`wrack.ts`)

Eight dead twigs and old propagules (1.3x the models, each with a smaller twig and propagule caught on
it up top) jammed in a tangle across the creek on its flat bed, 10 cm west of `DAM`: sticks standing
on end with their feet in the mud, propagules caught across them, the heap's top 2 cm out of the
water. The pieces are kinematic bodies that only the log meets. The lizard meets the tangle as one
slab from bank to bank, cut into eight equal cells along the creek (one per piece, fixed cuboids in
`DAM_GROUP` that only the player collides with): it stops a swimmer, and its top can be climbed or
landed on. A cell turns off when its piece comes out, opening a gap.

Each piece has a `hold` (1 to 0). It gives way only to hard knocks (the user's ask, 2026-11-19: not
"touch it and it drops"):
- A ram, the snout meeting its cell (`touching`, within `PUSH_GAP`) after being clear of it: `RAM`
  (2.4) per m/s over 0.05, so a fast swim (0.24) takes about 0.45 and a slow one under 0.25.
- Pressing on it: `GRIND` (0.04) a second.
- A landing on it from at least 0.1 s in the air (`MIN_AIR`), on top or through into the water
  within `ON_TANGLE` of its cell: `STOMP` (1) per m/s of fall over 0.2, and it's pressed down
  (`dip`).
- Each knock passes `NEIGHBOUR` (0.15) of itself to the pieces either side, so wear stays where
  the lizard works and the dam doesn't go all at once.

Knocks set pieces rocking on their feet (a damped spring, `shake`), and a landing shudders the whole
heap. Loosening, a piece sags: it leans over further and settles. At hold 0 it topples out over
`FALL_TIME` (0.7 s), the way it was knocked but borne east by the creek, tugging `LOOSEN` (0.1) off
its neighbours. Once `SLACK_AT` (4) are out, the rest slacken once (`SLACKEN`, 0.08 off each, with
a shudder) but each still has to be knocked out (the user's ask, 2026-11-19: not all flowing out
after four). A ram takes `RAM` (5) times its speed (a fast swim a third to half a piece, a slow one under a fifth), a landing `STOMP` (1). In play that's about 8 fast rams, fewer with landings mixed in. `CREEK_FLOW.open` is the share out (`onCleared` once all of
them are).

Loose pieces roll along the bed with the current. In the channel, within 0.1 m of the snag line, they
rack up on it in turn (`SLOTS`, from the knob's tip out across), standing and leaning downstream with
their tops just awash (`onRacked`). The drowned trunk is solid but lies 27 cm down, too deep to catch
a floating log until the wrack stands up on it. `rackAll` (hook `rackWrack`) racks them all at once
for tests; `pushWrack(i, x, z)` frees one at once.

## Propagules (`pods.ts`)

The 90 fallen red mangrove propagules that `props.ts` places (same random draws as before: floating
flat in the shallows, lying on the mud, stuck upright where they took root) are moved by `Pods` and
drawn as one InstancedMesh, with no colliders. The lizard's body seen from above (hips to snout)
pushes any it meets out of the way, carrying them at about its own speed along the push and turning
them when met off-centre. Floating ones drift on `current()`; on the mud they stop quickly; they
won't go up a bank. An upright seedling it walks or swims into topples flat over 0.35 s and is then
loose. Hook `pods()`.

## Vitals

The island's four bars (`src/player/vitals.ts`, drawn by `createVitalsPanel` in `src/vitalsPanel.ts`, bottom
right) run here as on the island: warmth from the sun on land (`ClimateSense`, with `lagoonLava` for
the black lava that warms best, and the instanced mangroves passed to `Cover` so they shade), lost in
the water and faster under it; air used under water; food burning down, and filled by biting the lagoon's algae (below); health mending while fed and warm, drained by freezing, starving or drowning, and taken
by stabs and bites. At none, `Wounds` lays the lizard down for `CAUGHT_TIME` (2.5 s); then the run puts it back
(`afterDown`) with full bars. Starting over (R) fills them too. `bootLagoon` holds the bars still
(`setVitals({ frozen: true })`, strikes still land) unless a test asks for `vitals`.

## Algae (`algae.ts`, models in `assets-src/lagoon.py`)

Not the open coast's red turf and sea lettuce but what grows in a sheltered mangrove lagoon:
gutweed (*Ulva intestinalis*), the bright green tube weed of calm brackish shallows (and a marine
iguana food), on the lava where it runs into the water (0.3 to 7 cm deep, round the knobs and along
the colony's coast); and *Bostrychia*, the dark red-purple moss-like alga of the "Bostrychietum" that
fringes mangrove prop roots at the waterline, on about half the roots (`rootWaterline` from
`buildLagoonProps`: where each root crosses the surface, pushed out to its bark). `lagoonAlgaeSites`
places them (seeded, 4.5 cm apart, about half grown at the start) for the island's `Algae`
(`src/world/algae.ts`, which takes a geometry per kind and optional sites), so patches regrow and
sprout as there. As on the island, "[F] to eat" shows while algae is within a bite (`createEatPrompt` in
`src/vitalsPanel.ts`), F bites (`Feeding`), and each mouthful fills food (`vitals.eat`). Hooks: `algae()`,
`bite()`, `feeding()`.

## Run and goals (`run.ts`)

As the dunes': the clock starts on the first move; going down (a heron's stab or a shark pup's bite
taking the last of its health, or the cold, hunger or drowning) puts the lizard back at the start, or at
the safe point once reached; reaching `FINISH` on the lava field wins. Crossing is the objective
(`LagoonRun.objective`, its own box over the goals, the hint following the wrack and the log). Goals
are side quests only (4; the steps the crossing needs anyway, the safe point, the wrack, the log and
the bridge, aren't goals, the user's rule 2026-11-19): hide from a stalking heron in the roots, ride
the log 1 s, survive a shark pup's bite (bitten without going down), swim with the rays. `GOAL_COUNT.lagoon` in `src/progress.ts` is 4.

Help text is terse, as on the dunes and in the tunnels: a four-line intro card (roots and deep water
lose a heron, don't turn on a shark pup, a stuck log could bridge the channel, the water chills and F
bites weed), the danger banner ("Stalked!", "Move!"), and short flashes for the safe point, the creek
flowing, the log coming loose, the bridge and a log lost to the sea. A catch names its cause
("Speared!", "Bitten!", "Too cold!", "Drowned!", "Starved!").

## Sharks and rays (`swimmers.ts`, models in `assets-src/lagoon.py`)

Three newborn blacktip shark pups (0.38 m, slim) and fifteen young golden cownose rays (0.24 m
across) keep to their own pools, steering toward points deep enough to swim. Drawn and steered
here, solid as capsules from `slabParts` (a pup's body in four lengths, a ray's disc in three slices;
off while a pup bites; docs/creatures.md). Each swims under the surface: its height is kept (only the smoothing changes it),
the top of its fins or wingtips (`height`, from the model's bounds plus the ray's bank) stays
`SUBMERGED` under the water, and it only heads where the water is `MIN_DEPTH` deep. Rays keep near the
bed; sharks cruise low and rise toward the surface when they come to look at a swimmer. Each has its own material, so the vertex shader bends it from its own uniforms:
a wave travelling down the shark's body, quicker and wider with speed, and the body curved a little
into a turn; the ray's wings rise and fall in a wave running back along them, in bouts of flapping
and gliding, banking into turns with the tail swinging out. Turn rates ease in and out.

A shark pup (`SHARK`) takes an interest now and then in a lizard swimming in its pool within 1.1 m
and comes over to circle it (`curious`), closer as it grows bolder; once close, out of mild
aggression, it may tense for 0.3 s (`tense`) and dart in to bite (`bite`). A lizard that swims straight
at a pup is bitten out of surprise, with no warning, if it comes on suddenly within 0.3 m (turning
more than 0.5 rad in the last half second, or 5 cm/s faster than its pace of the last 0.4 s or so),
or while the pup faces it (head within 0.6 rad of the lizard) within 0.38 m, sudden or not; one
coming at it steadily from its side or behind makes it bolt (the user's ask, 2026-11-20). A bite takes
`VITALS.sharkBite` (30%) of the lizard's health (`prey.struck('shark', …)`), and a tensing or biting
pup shows as `chased` on the HUD.

The rays (`RAY`) drift between keeping company and going alone every 4 to 11 s. Keeping company,
they steer as boids with the others of their pool (in line, toward the middle, spread out when
close), taking up the first one's goal, so schools form, wander and break up. A swimming lizard
heading at a ray within 36 cm, or anywhere within 15 cm, sends it veering off (`shy`).

## Juvenile fish (`fry.ts`, models in `assets-src/lagoon.py`)

The mangrove roots are the lagoon's nursery: about a dozen shoals (`FRY`) of mullet fry and young
snapper, 6 to 10 fish each, each at home where at least four prop roots stand in water together
(`rootPosts` from `buildLagoonProps`: each root where it crosses the surface, as an upright post).
The models come from reef.py's `fish` and share its swimming shader (`swimMaterial` in
`src/creatures/fish.ts`). A fry hangs nearly still, then darts for 0.06 to 0.14 s to a spot beside a
root or in the gap between two and glides to a stop; shoal-mates within 10 cm often dart after it. Fry
slide round the posts rather than through them, keep out of water under 2.2 cm and stay just under the
surface. The lizard or a shark pup within 17 cm sends the fry it nears bolting into the roots on the
far side. Drawn only, with their own random numbers; cheap, so tests leave them swimming. Hooks:
`fry()`, `fryShoals()`, `fryDarts()`.

## Tests (`tests/lagoon.spec.ts`, `tests/helpers/bootLagoon.ts`)

`bootLagoon` holds the herons and the swimmers still unless a test asks for them. Hooks:
`herons()`, `heronBody(i)`, `placeHeron`, `haunts(i)`, `tangle`, `wadeable`, `log()` (with its
`spine`, the way along its top), `placeLog`, `logPoint`, `wrack()` (each piece's `hold` and `shake`), `pushWrack`, `rackWrack`, `pods()`,
`swimmers()`, `placeSwimmer`, `vitals()`, `setVitals`, `channel`, `current`, `depth`, `run()`, `restart`, `mangroves()`,
`marks()`. The hunting tests stand heron 1 at
its first spot facing south over the open flat. The log test runs the whole gate in about 6,000
steps (around 15 s): the dam loosed with `pushWrack`, the log shoved loose, its drift out of the
pool and down to where it catches, and the walk from the west bank along its `spine` onto the lava
and to the light. The dam test checks that a slow push only shakes it and is stopped, that fast rams
free no piece at once but clear it within about 6 to 24, and that a landing from the bank stands
the lizard on the heap and hops on it work pieces free. The propagule test walks into a floating one
and an upright one.
