class_name FollowCamera
extends Camera3D
## The game's follow camera (src/camera/followCamera.ts): orbits behind the lizard on a spring arm,
## Q/E or mouse drag to orbit, wheel to zoom, swings back behind while the lizard is steered, and
## pulls in before ground or rock gets between it and the lizard.

const S := World.S
const CAM := {target_height = 0.03, distance = 0.38, min_distance = 0.15, max_distance = 1.2,
	pitch = 0.28, min_pitch = -0.15, max_pitch = 1.25, probe = 0.012, min_arm = 0.05,
	arm_return = 4.0, vfollow = 10.0, recenter = 4.0, linger = 1.0, delay = 1.5}

var target: Lizard
var yaw := 0.0
var pitch_angle: float = CAM.pitch
var distance: float = CAM.distance
var arm: float = CAM.distance
var look := Vector2.ZERO
var zoom := 0.0
var _since_look := 99.0
var _since_steer := 99.0
var _focus := Vector3.ZERO

func _ready() -> void:
	fov = 50
	near = 0.005 * S
	far = 40.0 * S

func snap() -> void:
	yaw = target.heading
	_focus = target.global_position + Vector3.UP * CAM.target_height * S
	_place(0.0)

func _process(dt: float) -> void:
	if not target: return
	if look != Vector2.ZERO: _since_look = 0.0
	_since_look += dt
	yaw += look.x
	pitch_angle = clampf(pitch_angle - look.y, CAM.min_pitch, CAM.max_pitch)
	distance = clampf(distance * pow(1.12, zoom), CAM.min_distance, CAM.max_distance)
	look = Vector2.ZERO; zoom = 0.0
	var mv: Vector2 = target.input.move
	if mv.length() > 0.1: _since_steer = 0.0
	_since_steer += dt
	if _since_look > CAM.delay and _since_steer < CAM.linger:
		yaw = lerp_angle(yaw, target.heading, 1.0 - exp(-CAM.recenter * dt))
	_place(dt)

func _place(dt: float) -> void:
	var p := target.get_global_transform_interpolated().origin + Vector3.UP * CAM.target_height * S
	_focus.x = p.x; _focus.z = p.z
	_focus.y = p.y if dt == 0.0 else lerpf(_focus.y, p.y, 1.0 - exp(-CAM.vfollow * dt))
	var cp := cos(pitch_angle)
	var dir := Vector3(cp * sin(yaw), -sin(pitch_angle), cp * cos(yaw))
	# Sphere cast back along the arm; pull in at once on a hit, grow back slowly.
	var shape := SphereShape3D.new(); shape.radius = CAM.probe * S
	var q := PhysicsShapeQueryParameters3D.new(); q.shape = shape
	q.transform = Transform3D(Basis(), _focus); q.motion = -dir * distance * S; q.collision_mask = 1
	q.exclude = [target.get_rid()]
	var hit := get_world_3d().direct_space_state.cast_motion(q)
	var allowed := distance * hit[0] if hit[0] < 1.0 else distance
	allowed = maxf(allowed, CAM.min_arm)
	arm = allowed if allowed < arm or dt == 0.0 else lerpf(arm, allowed, 1.0 - exp(-CAM.arm_return * dt))
	var at := _focus - dir * arm * S
	global_position = at
	look_at(_focus, Vector3.UP)
