extends Node3D
## Godot demo of the island stage's shore and swim area: the same ground, rocks, rock piles and sea
## as the real game, with the marine iguana as a spring-suspended rigid body. Start, controls and
## camera follow the game. Command-line `-- probe <name>` runs a scripted check (tests/).

const S := World.S
## The game's START: out on the south shore's lava facing the sea (x, z, yaw).
const START := Vector3(1.6, -1.45, 2.2)

var world: World
var lizard: Lizard
var cam: FollowCamera
var env: Environment
var hud: Label
var probe: Node
var _drag := false
var _under := false

func _ready() -> void:
	env = Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("c6e4ef")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("dff2ff")
	env.ambient_light_energy = 0.45
	env.fog_enabled = true
	env.fog_mode = Environment.FOG_MODE_DEPTH
	env.fog_light_color = Color("c6e4ef")
	env.fog_depth_begin = 2.0 * S
	env.fog_depth_end = 8.0 * S
	env.fog_depth_curve = 1.0
	env.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	var we := WorldEnvironment.new(); we.environment = env; add_child(we)
	var sun := DirectionalLight3D.new()
	sun.light_color = Color("fff1d6"); sun.light_energy = 0.7
	sun.shadow_enabled = true
	sun.directional_shadow_mode = DirectionalLight3D.SHADOW_ORTHOGONAL
	sun.directional_shadow_max_distance = 3.0 * S
	sun.shadow_bias = 0.03; sun.shadow_normal_bias = 0.6
	add_child(sun)
	sun.look_at_from_position(Vector3(2.5, 5, 1.7), Vector3.ZERO, Vector3.UP)
	world = World.new(); add_child(world)
	lizard = Lizard.new(); lizard.world = world; add_child(lizard)
	respawn()
	cam = FollowCamera.new(); cam.target = lizard; add_child(cam); cam.make_current(); cam.snap()
	_build_outline()
	hud = Label.new(); hud.position = Vector2(14, 10)
	hud.add_theme_color_override("font_color", Color(1, 1, 1)); hud.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.7))
	hud.add_theme_constant_override("outline_size", 5)
	var layer := CanvasLayer.new(); add_child(layer); layer.add_child(hud)
	var args := OS.get_cmdline_user_args()
	if args.size() >= 2 and args[0] == "probe":
		probe = load("res://tests/probe.gd").new(); probe.main = self; probe.name_ = args[1]; add_child(probe)

func respawn(at := START) -> void:
	var y := world.height_at(at.x * S, at.y * S) + Lizard.M.ride * S + 0.02
	lizard.global_position = Vector3(at.x * S, y, at.y * S)
	lizard.set_heading(at.z)
	lizard.linear_velocity = Vector3.ZERO; lizard.angular_velocity = Vector3.ZERO
	lizard.reset_physics_interpolation()

func _build_outline() -> void:
	# The game's ink: one screen pass drawing dark lines where depth jumps, within 2.5 m.
	var quad := MeshInstance3D.new(); var qm := QuadMesh.new(); qm.size = Vector2(2, 2); qm.flip_faces = true
	quad.mesh = qm; quad.extra_cull_margin = 16384; quad.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	var m := ShaderMaterial.new(); m.shader = load("res://scripts/outline.gdshader"); quad.material_override = m
	quad.name = "Outline"
	cam.add_child(quad)

func _unhandled_input(e: InputEvent) -> void:
	if e is InputEventMouseButton:
		if e.button_index == MOUSE_BUTTON_LEFT or e.button_index == MOUSE_BUTTON_RIGHT: _drag = e.pressed
		elif e.pressed and e.button_index == MOUSE_BUTTON_WHEEL_UP: cam.zoom -= 1
		elif e.pressed and e.button_index == MOUSE_BUTTON_WHEEL_DOWN: cam.zoom += 1
	elif e is InputEventMouseMotion and _drag:
		cam.look += Vector2(-e.relative.x, -e.relative.y) * 0.006
	elif e is InputEventKey and e.pressed and not e.echo and e.keycode == KEY_R:
		respawn()
	elif e is InputEventScreenDrag:
		cam.look += Vector2(-e.relative.x, -e.relative.y) * 0.006

func _physics_process(_dt: float) -> void:
	if probe: return
	var k := func(a: Key, b: Key) -> float: return 1.0 if Input.is_key_pressed(a) or Input.is_key_pressed(b) else 0.0
	lizard.input = {
		move = Vector2(k.call(KEY_D, KEY_RIGHT) - k.call(KEY_A, KEY_LEFT), k.call(KEY_W, KEY_UP) - k.call(KEY_S, KEY_DOWN)),
		run = Input.is_key_pressed(KEY_SHIFT), jump = Input.is_key_pressed(KEY_SPACE), bite = false}

func _process(dt: float) -> void:
	var orbit := (1.0 if Input.is_key_pressed(KEY_E) else 0.0) - (1.0 if Input.is_key_pressed(KEY_Q) else 0.0)
	cam.look.x -= orbit * 2.5 * dt
	# Under the surface the fog closes in blue-green, as in the game.
	var under := cam.global_position.y < World.WATER_Y and cam.global_position.x > World.OCEAN_X0
	if under != _under:
		_under = under
		var c := Color("2a7f8c") if under else Color("c6e4ef")
		env.background_color = c; env.fog_light_color = c
		env.fog_depth_begin = 0.05 * S if under else 2.0 * S
		env.fog_depth_end = 1.4 * S if under else 8.0 * S
	var l := lizard
	hud.text = "Godot demo: island shore and swim   (W/S move, A/D turn, Shift run, Space jump or rise, Q/E or drag orbit, wheel zoom, R restart)\n%s   %d fps" % [l.state + (" climbing" if l.climbing else ""), Engine.get_frames_per_second()]
