class_name Lizard
extends RigidBody3D
## The marine iguana as a physical body, the hermit crab demo's way: a dynamic rigid body held up
## off the ground by springs on rays (no kinematic character controller), driven by limited forces
## toward the speed the controls ask for, and turned toward the ground's slope. Climbing is the
## springs reaching up onto a top ahead; swimming is buoyancy and water drag. Tuning numbers are the
## real game's (src/player/movement.ts), in metres, scaled to decimetre units by S.

const S := World.S
const M := {
	walk = 0.25, run = 0.6, back = 0.15,
	ground_accel = 3.0, ground_decel = 6.0, air_accel = 1.2,
	turn_rate = deg_to_rad(90.0),
	jump_height = 0.1, gravity = 3.5, fall_scale = 1.3, cut_scale = 3.0, max_fall = 3.0,
	coyote = 0.1, buffer = 0.1,
	swim = 0.14, swim_fast = 0.24, swim_back = 0.06, swim_drag = 3.0, swim_vdrag = 5.0, sink = 0.06,
	swim_tilt = deg_to_rad(35.0), swim_tilt_time = 0.5, swim_rise = 0.25, swim_tilt_rate = 3.0,
	radius = 0.012, half_length = 0.048,
	## Belly-centre height above the feet the springs hold it at (the game's capsule centre).
	ride = 0.02,
	## Highest top it scrambles onto from a stand (the game's CLIMB_MAX) and lowest drop the springs follow.
	climb_max = 0.075, reach_down = 0.012,
	## Out of the water, a climb waits for this long a push on the face (the game's WET_CLIMB_PUSH).
	wet_push = 0.4,
}
## Where along the body (m, from the capsule's middle, + toward the snout) the springs' rays are,
## and the probe ahead of the snout that finds tops to climb onto.
const BACK_Z := -0.035
const FRONT_Z := 0.035
const PROBE_Z := 0.075

var world: World
var heading := 0.0
var input := {move = Vector2.ZERO, run = false, jump = false, bite = false}
var grounded := false
var swimming := false
var climbing := false
var state := "idle"
var swim_pitch := 0.0
var _tilt_timer := 0.0
var _jump_held := false
var _jump_buffer := 0.0
var _coyote := 0.0
var _jumping := false
var _push := 0.0
var _scramble_y := NAN
var _scramble_t := 0.0
var _normal := Vector3.UP
var _pitch := 0.0
var model: Node3D
var anim: AnimationPlayer
var _clip := ""
var _lean := Quaternion()
var _model_offset := Vector3.ZERO

func _init() -> void:
	mass = 1.0
	gravity_scale = 1.0
	can_sleep = false
	continuous_cd = true
	collision_layer = 4
	collision_mask = 1 | 2
	physics_material_override = PhysicsMaterial.new()
	physics_material_override.friction = 0.0
	physics_material_override.rough = false
	angular_damp = 0.0
	linear_damp = 0.0
	linear_damp_mode = RigidBody3D.DAMP_MODE_REPLACE
	angular_damp_mode = RigidBody3D.DAMP_MODE_REPLACE
	# The physics capsule stays level and only turns about the vertical (as in the game): the drawn
	# lizard leans with the ground instead, so contacts can't kick the body about.
	axis_lock_angular_x = true
	axis_lock_angular_z = true
	contact_monitor = true
	max_contacts_reported = 6

## The most upward-facing contact this step (y of its normal; 0 with none): resting on a rock's
## rim between the springs' rays still counts as standing on something.
var _rest := 0.0
var _rest_y := 0.0

func _integrate_forces(st: PhysicsDirectBodyState3D) -> void:
	_rest = 0.0
	for i in st.get_contact_count():
		var n := st.get_contact_local_normal(i)
		if n.y > _rest: _rest = n.y; _rest_y = st.get_contact_local_position(i).y

func _ready() -> void:
	var cap := CapsuleShape3D.new()
	cap.radius = M.radius * S
	cap.height = 2.0 * (M.half_length + M.radius) * S
	var cs := CollisionShape3D.new(); cs.shape = cap
	cs.rotation = Vector3(PI / 2, 0, 0)
	add_child(cs)
	model = load("res://assets/lizard.glb").instantiate()
	# The capsule runs snout to hips: the model's snout is 6.6 cm ahead of its origin.
	model.scale = Vector3.ONE * S
	_model_offset = Vector3(0, -M.ride * S, -0.01 * S)
	model.position = _model_offset
	add_child(model)
	for mi in model.find_children("*", "MeshInstance3D", true, false):
		for i in mi.get_surface_override_material_count():
			var base: Material = mi.mesh.surface_get_material(i)
			if base is BaseMaterial3D:
				var m: BaseMaterial3D = base.duplicate()
				m.diffuse_mode = BaseMaterial3D.DIFFUSE_TOON
				m.specular_mode = BaseMaterial3D.SPECULAR_DISABLED
				m.roughness = 1.0
				mi.set_surface_override_material(i, m)
	anim = model.find_children("*", "AnimationPlayer", true, false)[0]
	for a in ["idle", "walk", "run", "swim"]:
		anim.get_animation(a).loop_mode = Animation.LOOP_LINEAR
	anim.play("idle")

func set_heading(h: float) -> void:
	heading = h
	global_basis = Basis(Vector3.UP, h)

func forward() -> Vector3:
	return Vector3(sin(heading), 0, cos(heading))

## Top of whatever is under a point (units), cast down from `above` units over it, or NAN.
func _top(p: Vector3, above: float, depth: float) -> Dictionary:
	var q := PhysicsRayQueryParameters3D.create(p + Vector3.UP * above, p + Vector3.DOWN * depth, 1, [get_rid()])
	return get_world_3d().direct_space_state.intersect_ray(q)

func submerged() -> float:
	## How far the top of the body is under the surface (units); negative when any of it is out.
	return World.WATER_Y - (global_position.y + M.radius * S)

func _physics_process(dt: float) -> void:
	var g: float = M.gravity * S
	var mv: Vector2 = input.move
	var f := forward()
	var feet := global_position.y - M.ride * S
	# Turning: A/D turn it on the spot or on the move, as in the game.
	heading -= mv.x * M.turn_rate * dt
	f = forward()

	# Springs: a ray under the hips, one under the shoulders, and a probe ahead of the snout.
	var up_reach: float = M.climb_max * S + M.ride * S
	var low: float = (M.radius + 0.006) * S
	var down_reach: float = M.reach_down * S
	var pos := global_position
	var hb := _top(pos + f * BACK_Z * S, low, M.ride * S + 1.0)
	var hf := _top(pos + f * FRONT_Z * S, low, M.ride * S + 1.0)
	var pushing := mv.y > 0.1
	var hp := {}
	if pushing: hp = _top(pos + f * PROBE_Z * S, up_reach, M.ride * S + 1.0)
	var valid := func(h: Dictionary) -> bool:
		return not h.is_empty() and h.position.y >= feet - down_reach - (0.004 * S if grounded else 0.0) and h.position.y <= feet + M.climb_max * S
	var hm := _top(pos, low, M.ride * S + 1.0)
	var vm: bool = valid.call(hm)
	var vb: bool = valid.call(hb)
	var vf: bool = valid.call(hf)
	var vp: bool = valid.call(hp)
	# A top ahead higher than a step: scramble onto it while pushing on (out of the water only after a
	# moment's push, so grazing at a pool's edge doesn't haul it out). Once started, the scramble
	# holds until it stands on the top, or it lets go of forward, or it has tried for a second.
	if not is_nan(_scramble_y):
		_scramble_t += dt
		var on_top: bool = vm and hm.position.y >= _scramble_y - 0.01 * S
		if on_top or not pushing or _scramble_t > 1.0:
			_scramble_y = NAN
	if is_nan(_scramble_y) and vp and hp.position.y > feet + 0.015 * S:
		var wet := swimming or feet < World.WATER_Y
		_push = _push + dt if wet else M.wet_push
		if _push >= M.wet_push and (not swimming or hp.position.y + M.ride * S + M.radius * S > World.WATER_Y + 0.004 * S):
			_scramble_y = hp.position.y; _scramble_t = 0.0; _push = 0.0
	elif not vp or hp.position.y <= feet + 0.015 * S:
		_push = 0.0
	climbing = not is_nan(_scramble_y)
	var climb_to := _scramble_y
	if climbing and swimming: _stop_swimming()
	var front_y := NAN
	if vf: front_y = hf.position.y
	if climbing: front_y = climb_to if is_nan(front_y) else maxf(front_y, climb_to)
	var back_y := NAN
	if vb: back_y = hb.position.y
	if vm:
		# The middle ray: under a rim the end rays both miss, it holds that end up.
		if is_nan(front_y) or hm.position.y > front_y: front_y = maxf(hm.position.y, front_y if not is_nan(front_y) else -INF)
		if is_nan(back_y) or hm.position.y > back_y: back_y = maxf(hm.position.y, back_y if not is_nan(back_y) else -INF)
	var supported := not is_nan(front_y) or not is_nan(back_y) or climbing
	# Resting on something the rays don't see (the capsule across a rim): stand on it.
	var resting := not supported and _rest > 0.6 and linear_velocity.y > -2.0
	if is_nan(front_y): front_y = back_y
	if is_nan(back_y): back_y = front_y - (0.03 * S if climbing else 0.0)
	if climbing: back_y = minf(back_y, feet)
	var was_grounded := grounded
	grounded = (supported or resting) and not swimming and not _jumping_up()
	if OS.get_cmdline_user_args().has("debug") and Engine.get_physics_frames() % 30 == 0: print("  sup=%s rest=%s grounded=%s vy=%.2f" % [supported, resting, grounded, linear_velocity.y])

	# Start or stop swimming: once the whole body is under; standing with the back out again.
	if not swimming and submerged() > 0.0 and not climbing:
		swimming = true
		_jumping = false
	elif swimming and supported and submerged() < -0.004 * S:
		_stop_swimming()

	var v := linear_velocity
	if swimming:
		_swim(dt, f, g)
	else:
		_land(dt, f, g, front_y, back_y, supported, was_grounded)

	# Orientation: yaw from the heading; pitch from the springs' two heights (so it noses up a rock
	# it scrambles onto) or the swim tilt; roll from the ground's slope across the body.
	var n := Vector3.UP
	var mid := _top(pos, M.ride * S + 0.2, M.ride * S + 0.6)
	if not mid.is_empty() and mid.normal.y > 0.4: n = mid.normal
	_normal = _normal.lerp(n, 1.0 - exp(-12.0 * dt)).normalized()
	var span := (FRONT_Z - BACK_Z) * S + (PROBE_Z - FRONT_Z) * S * (1.0 if climbing else 0.0)
	var goal_pitch := 0.0
	if swimming: goal_pitch = swim_pitch
	elif supported: goal_pitch = clampf(atan2(front_y - back_y, span), -0.9, 0.9)
	else: goal_pitch = clampf(-linear_velocity.y / (6.0), -0.4, 0.3)
	_pitch = lerp_angle(_pitch, goal_pitch, 1.0 - exp(-14.0 * dt))
	# The body: yaw only, eased toward the heading.
	var dyaw := wrapf(heading - global_basis.get_euler().y, -PI, PI)
	angular_velocity = Vector3(0, dyaw * 20.0, 0)
	# The drawn lizard: pitched and rolled with the ground, about the capsule's middle.
	var flat := Vector3(0, 0, 1)
	var fl := (flat * cos(_pitch) + Vector3.UP * sin(_pitch)).normalized()
	var local_n := global_basis.orthonormalized().inverse() * (_normal if not swimming else Vector3.UP)
	var right := local_n.cross(fl).normalized()
	var up := fl.cross(right).normalized()
	_lean = _lean.slerp(Basis(right, up, fl).get_rotation_quaternion(), 1.0 - exp(-16.0 * dt))
	_animate(dt)

func _jumping_up() -> bool:
	return _jumping and linear_velocity.y > 0.0

func _land(dt: float, f: Vector3, g: float, front_y: float, back_y: float, supported: bool, was_grounded: bool) -> void:
	gravity_scale = 1.0
	var mv: Vector2 = input.move
	var v := linear_velocity
	var jump_pressed: bool = input.jump and not _jump_held
	_jump_held = input.jump
	_jump_buffer = M.buffer if jump_pressed else maxf(0.0, _jump_buffer - dt)
	_coyote = M.coyote if grounded else maxf(0.0, _coyote - dt)
	if _jumping and linear_velocity.y <= 0.0 and grounded: _jumping = false
	var speed: float = (M.back if mv.y < 0 else (M.run if input.run else M.walk)) * S
	var target := f * mv.y * speed
	if grounded and not supported:
		# Perched on a rim: no spring, but the legs still push it along.
		var dv := (target - v); dv.y = 0
		apply_central_force((dv * 12.0).limit_length(M.ground_accel * S) * mass)
	elif grounded:
		# The spring: hold the belly at ride height over the springs' mean top (higher of the two
		# when climbing, so it hauls itself up), damped, never pulling down harder than gravity.
		var want := (front_y + back_y) * 0.5 + M.ride * S
		if climbing: want = _scramble_y + M.ride * S
		var gap := global_position.y - want
		var a := g + clampf(-gap * 260.0 - v.y * 26.0, -g, 5.0 * g)
		apply_central_force(Vector3.UP * a * mass)
		var n := _normal
		var dv := (target - v).slide(n)
		var limit: float = (M.ground_accel if target.length() > v.slide(n).length() else M.ground_decel) * S
		apply_central_force((dv * 12.0).limit_length(limit) * mass)
	else:
		# In the air: a little steering, a quicker fall, a cut short hop when Space is let go.
		var dv := (target - v); dv.y = 0
		apply_central_force((dv * 4.0).limit_length(M.air_accel * S) * mass)
		if v.y < 0.0: apply_central_force(Vector3.DOWN * g * (M.fall_scale - 1.0) * mass)
		elif _jumping and not input.jump: apply_central_force(Vector3.DOWN * g * (M.cut_scale - 1.0) * mass)
		if v.y < -M.max_fall * S: linear_velocity.y = -M.max_fall * S
	if _jump_buffer > 0.0 and _coyote > 0.0 and not _jumping:
		linear_velocity.y = sqrt(2.0 * g * M.jump_height * S)
		_jumping = true; _jump_buffer = 0.0; _coyote = 0.0; grounded = false
		_play("jump", 0.05)

func _swim(dt: float, f: Vector3, g: float) -> void:
	# Buoyancy cancels gravity; drag eases the velocity toward the stroke; left alone it sinks slowly,
	# and Space tilts the snout up for half a second, rising. The back stays just under the surface.
	gravity_scale = 0.0
	var mv: Vector2 = input.move
	var jump_pressed: bool = input.jump and not _jump_held
	_jump_held = input.jump
	if jump_pressed: _tilt_timer = M.swim_tilt_time
	_tilt_timer = maxf(0.0, _tilt_timer - dt)
	var tilt_goal: float = M.swim_tilt if _tilt_timer > 0.0 else 0.0
	swim_pitch += (tilt_goal - swim_pitch) * (1.0 - exp(-M.swim_tilt_rate * dt))
	var upness: float = swim_pitch / M.swim_tilt
	var speed: float = (M.swim_back if mv.y < 0 else (M.swim_fast if input.run else M.swim)) * S
	var along := mv.y * speed
	var horizontal := along * cos(swim_pitch)
	var rise: float = (-M.sink + (M.swim_rise + M.sink) * upness) * S + maxf(0.0, along) * sin(swim_pitch)
	var v := linear_velocity
	var hv := Vector3(v.x, 0, v.z)
	var force := (f * horizontal - hv) * M.swim_drag
	force.y = (rise - v.y) * M.swim_vdrag
	var ceiling := World.WATER_Y - M.radius * S
	if global_position.y > ceiling - 0.01:
		# At the surface the water holds it, its back just awash.
		force.y = (-(global_position.y - ceiling) * 40.0 - v.y * 8.0)
		if rise < 0.0: force.y = minf(force.y, (rise - v.y) * M.swim_vdrag)
	apply_central_force(force * mass)

func _stop_swimming() -> void:
	swimming = false
	swim_pitch = 0.0
	_tilt_timer = 0.0
	gravity_scale = 1.0

func _play(clip: String, blend := 0.15) -> void:
	if clip == _clip: return
	_clip = clip
	anim.play(clip, blend)

func _animate(_dt: float) -> void:
	var v := linear_velocity
	var hs := Vector2(v.x, v.z).length() / S
	if swimming:
		state = "swim"
		_play("swim", 0.25)
		anim.speed_scale = clampf(maxf(hs, 0.05) / 0.14, 0.4, 2.5)
	elif not grounded:
		state = "jump" if v.y > 0 else "fall"
		if v.y <= 0.0 and _clip != "fall" and _clip != "jump": _play("fall", 0.15)
		elif v.y <= -0.3 and _clip == "jump": _play("fall", 0.15)
		anim.speed_scale = 1.0
	elif hs > 0.02:
		var run := hs > 0.4
		state = "run" if run else "walk"
		_play(state, 0.15)
		anim.speed_scale = clampf(hs / (0.3 if run else 0.15), 0.3, 5.0)
	else:
		state = "idle"
		_play("idle", 0.25)
		anim.speed_scale = 1.0

func _process(_dt: float) -> void:
	var b := Basis(_lean)
	model.basis = b * Basis.from_scale(Vector3.ONE * S)
	model.position = b * _model_offset
