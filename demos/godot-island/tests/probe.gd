extends Node
## Scripted checks, run headless (tests/run.sh): drive the lizard with fixed input for a few
## seconds of game time and print where it got to.
var main
var name_ := ""
var t := 0.0
var log_every := 0.5
var _next := 0.0
var plan := []
var _maxw := 0.0
var _sumw := 0.0
var _n := 0
var _air := 0
var _maxturn := 0.0
var _prev_b := Basis()

var shots := []

func _ready() -> void:
	for a in OS.get_cmdline_user_args():
		if a.begins_with("shoot="): for x in a.substr(6).split(","): shots.append(float(x))
	match name_:
		"walk": plan = [[0.5, {}], [3.0, {move = Vector2(0, 1)}], [1.0, {}]]
		"sea": # from START, run out to sea and swim
			plan = [[0.3, {}], [6.0, {move = Vector2(0, 1), run = true}], [3.0, {move = Vector2(0, 1)}], [1.0, {move = Vector2(0, 1), jump = true}], [2.0, {move = Vector2(0, 1)}]]
		"pile": # onto the south rock pile from the land end
			main.respawn(Vector3(1.55 - 0.2, -2.45, PI / 2))
			plan = [[0.3, {}], [8.0, {move = Vector2(0, 1)}]]
		"swimout": # swim to the north pile's sea end and climb out
			main.respawn(Vector3(2.0 + 1.1, 3.3, -PI / 2))
			plan = [[0.2, {}]]
			for i in 8: plan.append_array([[0.6, {move = Vector2(0, 1)}], [0.6, {move = Vector2(0, 1), jump = true}]])
		"rough": # along the shore, over the south lava, the beach and the north lava
			main.respawn(Vector3(1.5, -3.6, 0.0))
			plan = [[0.3, {}], [14.0, {move = Vector2(0, 1), run = true}]]
			log_every = 1.0
		"rough_walk":
			main.respawn(Vector3(1.5, -3.6, 0.0))
			plan = [[0.3, {}], [14.0, {move = Vector2(0, 1)}]]
			log_every = 1.0
		"jump": plan = [[0.3, {}], [0.2, {jump = true}], [1.2, {}]]
		"shot":
			plan = [[1.0, {}]]
	if name_ != "shot": print("probe ", name_, " start ", _fmt())

func _fmt() -> String:
	var l: Lizard = main.lizard
	var p := l.global_position / World.S
	var e := l.global_basis.get_euler()
	return "t=%.1f p=(%.3f, %.3f, %.3f) ground=%.3f v=%.2f %s%s%s pitch=%.0f roll=%.0f" % [t, p.x, p.y, p.z,
		main.world.height_at(l.global_position.x, l.global_position.z) / World.S,
		l.linear_velocity.length() / World.S, l.state, " climbing" if l.climbing else "", " swimming" if l.swimming else "",
		rad_to_deg(-e.x), rad_to_deg(e.z)]

func _physics_process(dt: float) -> void:
	t += dt
	if not shots.is_empty() and t >= shots[0]:
		var at: float = shots.pop_front()
		_shoot.call_deferred(at)
	var acc := 0.0
	var cur := {}
	for s in plan:
		acc += s[0]
		if t <= acc: cur = s[1]; break
	if t > acc:
		if name_ == "shot":
			await RenderingServer.frame_post_draw
			main.get_viewport().get_texture().get_image().save_png("/tmp/godot_shot.png")
		else: print("probe ", name_, " end ", _fmt(), "\n  max ang vel %.1f rad/s, rms %.2f, max turn per step %.1f deg, air steps %d of %d" % [_maxw, sqrt(_sumw / maxf(_n, 1)), _maxturn, _air, _n])
		get_tree().quit(); set_physics_process(false); return
	main.lizard.input = {move = cur.get("move", Vector2.ZERO), run = cur.get("run", false), jump = cur.get("jump", false), bite = false}
	if t >= _next and name_ != "shot": _next += log_every; print(_fmt())
	var l: Lizard = main.lizard
	_maxw = maxf(_maxw, l.angular_velocity.length())
	_sumw += l.angular_velocity.length_squared(); _n += 1
	if l.state == "fall": _air += 1
	var b := l.global_basis
	if _prev_b != Basis():
		var turn := rad_to_deg((b * _prev_b.inverse()).get_rotation_quaternion().get_angle())
		_maxturn = maxf(_maxturn, turn)
		if turn > 6.0 or absf(l.linear_velocity.y) > 6.0: print("  spike t=%.2f turn=%.1f vy=%.2f %s" % [t, turn, l.linear_velocity.y / World.S, _fmt()])
	_prev_b = b

func _shoot(at: float) -> void:
	await RenderingServer.frame_post_draw
	main.get_viewport().get_texture().get_image().save_png("/tmp/shot_%.1f.png" % at)
