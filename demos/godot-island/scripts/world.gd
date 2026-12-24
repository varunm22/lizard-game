class_name World
extends Node3D
## The east shore of the real game's island, rebuilt from data exported out of the Three.js game:
## the same ground heights and colours (3.1 cm grid), the same rocks and rock piles (exact hulls),
## the algae where the game puts them, and the sea at the same height. Godot units are decimetres
## (S units per metre), so the physics engine works at a comfortable scale; it looks the same.

const S := 10.0
const WATER_Y := -0.045 * S
## The water sheet starts here (m east); everything west of it is dry land, as in the game.
const OCEAN_X0 := 1.0 * S
const SEA_FLOOR := (-0.045 - 0.4) * S

var nx: int
var nz: int
var x0: float
var z0: float
var step: float
var heights := PackedFloat32Array()
var toon: Shader

func _ready() -> void:
	toon = load("res://scripts/toon.gdshader")
	_build_terrain()
	_build_rocks()
	_build_algae()
	_build_water()
	_build_far()
	_build_walls()

func _mat(vertex_colors := true, tint := Color.WHITE) -> ShaderMaterial:
	var m := ShaderMaterial.new(); m.shader = toon
	m.set_shader_parameter("tint", tint)
	m.set_shader_parameter("use_vertex", vertex_colors)
	return m

## Ground height (units) at a world point, from the exported grid (bilinear), or null-ish off the grid.
func height_at(x: float, z: float) -> float:
	var fx := (x - x0) / step; var fz := (z - z0) / step
	if fx < 0 or fz < 0 or fx >= nx - 1 or fz >= nz - 1: return SEA_FLOOR if x > x0 else 0.0
	var ix := int(fx); var iz := int(fz); fx -= ix; fz -= iz
	var a := heights[iz * nx + ix]; var b := heights[iz * nx + ix + 1]
	var c := heights[(iz + 1) * nx + ix]; var d := heights[(iz + 1) * nx + ix + 1]
	return lerpf(lerpf(a, b, fx), lerpf(c, d, fx), fz)

func _build_terrain() -> void:
	var f := FileAccess.open("res://assets/terrain.bin", FileAccess.READ)
	nx = f.get_32(); nz = f.get_32()
	x0 = f.get_float() * S; z0 = f.get_float() * S; step = f.get_float() * S
	heights.resize(nx * nz)
	for i in nx * nz: heights[i] = f.get_float() * S
	var cols := f.get_buffer(nx * nz * 3)
	var verts := PackedVector3Array(); verts.resize(nx * nz)
	var colors := PackedColorArray(); colors.resize(nx * nz)
	for iz in nz:
		for ix in nx:
			var i := iz * nx + ix
			verts[i] = Vector3(x0 + ix * step, heights[i], z0 + iz * step)
			colors[i] = Color8(cols[i * 3], cols[i * 3 + 1], cols[i * 3 + 2])
	var idx := PackedInt32Array()
	var faces := PackedVector3Array()
	for iz in nz - 1:
		for ix in nx - 1:
			var a := iz * nx + ix; var b := a + 1; var c := a + nx; var d := c + 1
			idx.append_array([a, b, c, b, d, c])
			faces.append_array([verts[a], verts[b], verts[c], verts[b], verts[d], verts[c]])
	var arr := []; arr.resize(Mesh.ARRAY_MAX)
	arr[Mesh.ARRAY_VERTEX] = verts; arr[Mesh.ARRAY_COLOR] = colors; arr[Mesh.ARRAY_INDEX] = idx
	var st := SurfaceTool.new(); st.create_from_arrays(arr); st.generate_normals()
	var mesh := st.commit()
	var mi := MeshInstance3D.new(); mi.mesh = mesh; mi.material_override = _mat(); add_child(mi)
	var body := StaticBody3D.new(); body.name = "Ground"; add_child(body)
	body.physics_material_override = PhysicsMaterial.new(); body.physics_material_override.friction = 0.6
	var shape := ConcavePolygonShape3D.new(); shape.set_faces(faces)
	var cs := CollisionShape3D.new(); cs.shape = shape; body.add_child(cs)

func _build_rocks() -> void:
	var f := FileAccess.open("res://assets/rocks.bin", FileAccess.READ)
	var count := f.get_32()
	var st := SurfaceTool.new(); st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var body := StaticBody3D.new(); body.name = "Rocks"; add_child(body)
	body.physics_material_override = PhysicsMaterial.new(); body.physics_material_override.friction = 0.8
	for r in count:
		var n := f.get_32(); var ni := f.get_32()
		var v := PackedVector3Array(); v.resize(n)
		for i in n: v[i] = Vector3(f.get_float(), f.get_float(), f.get_float()) * S
		var idx := PackedInt32Array(); idx.resize(ni)
		for i in ni: idx[i] = f.get_32()
		var cb := f.get_buffer(n * 3)
		for t in range(0, ni, 3):
			var p0 := v[idx[t]]; var p1 := v[idx[t + 1]]; var p2 := v[idx[t + 2]]
			var nrm := (p1 - p0).cross(p2 - p0).normalized()
			for k in [0, 2, 1]:
				var i := idx[t + k]
				st.set_color(Color8(cb[i * 3], cb[i * 3 + 1], cb[i * 3 + 2]))
				st.set_normal(nrm)
				st.add_vertex(v[i])
		var hull := ConvexPolygonShape3D.new(); hull.points = v
		var cs := CollisionShape3D.new(); cs.shape = hull; body.add_child(cs)
	var mi := MeshInstance3D.new(); mi.mesh = st.commit(); mi.material_override = _mat(); add_child(mi)

func _build_algae() -> void:
	var f := FileAccess.open("res://assets/algae.bin", FileAccess.READ)
	var count := f.get_32()
	var blob := SphereMesh.new(); blob.radius = 0.12; blob.height = 0.1; blob.radial_segments = 7; blob.rings = 3
	var mm := MultiMesh.new(); mm.transform_format = MultiMesh.TRANSFORM_3D; mm.use_colors = true; mm.mesh = blob
	mm.instance_count = count
	var rng := RandomNumberGenerator.new(); rng.seed = 7
	for i in count:
		var p := Vector3(f.get_float(), f.get_float(), f.get_float()) * S; var grown := f.get_float()
		var s := (0.6 + 0.6 * rng.randf()) * clampf(grown, 0.3, 1.0)
		var b := Basis(Vector3.UP, rng.randf() * TAU).scaled(Vector3(s * (1.0 + rng.randf()), s, s))
		mm.set_instance_transform(i, Transform3D(b, p))
		mm.set_instance_color(i, Color(0.36, 0.56 + 0.12 * rng.randf(), 0.26))
	var mi := MultiMeshInstance3D.new(); mi.multimesh = mm
	var m := _mat(false); m.set_shader_parameter("use_instance", true); mi.material_override = m
	add_child(mi)

func _build_water() -> void:
	# A grid over the sea, with the depth under each vertex in its colour, so the shader shades the
	# shallows light and see-through and the open sea deep blue, like the game's sea.
	var z1 := 50.0
	var xs := []; var x := OCEAN_X0
	while x < x0 + (nx - 1) * step: xs.append(x); x += step * 2
	for e in [45.0, 60.0, 80.0, 120.0]: xs.append(e)
	var zs := []; var z := -z1
	while z <= z1: zs.append(z); z += step * 2 if absf(z) < 42 else 2.0
	var st := SurfaceTool.new(); st.begin(Mesh.PRIMITIVE_TRIANGLES)
	var depth := func(px: float, pz: float) -> float: return WATER_Y - height_at(px, pz)
	for j in zs.size() - 1:
		for i in xs.size() - 1:
			var q := [Vector2(xs[i], zs[j]), Vector2(xs[i + 1], zs[j]), Vector2(xs[i], zs[j + 1]), Vector2(xs[i + 1], zs[j + 1])]
			for k in [0, 2, 1, 1, 2, 3]:
				var p: Vector2 = q[k]
				var dp: float = depth.call(p.x, p.y) if absf(p.y) < 40.0 else WATER_Y - SEA_FLOOR
				st.set_color(Color(clampf(dp / (0.4 * S), 0.0, 1.0), 0, 0))
				st.set_normal(Vector3.UP)
				st.add_vertex(Vector3(p.x, WATER_Y, p.y))
	var mi := MeshInstance3D.new(); mi.name = "Water"; mi.mesh = st.commit()
	var m := ShaderMaterial.new(); m.shader = load("res://scripts/water.gdshader"); mi.material_override = m
	mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(mi)

func _build_far() -> void:
	# Past the exported strip: open sea floor out east, and the island's ground running on inland, to
	# the fog, as in the game (which has 8 m of land, fogged from 2 m).
	var sea := PlaneMesh.new(); sea.size = Vector2(120, 140)
	var smi := MeshInstance3D.new(); smi.mesh = sea; smi.position = Vector3(x0 + (nx - 1) * step + 60.0 - 0.05, SEA_FLOOR + 0.05, 0)
	smi.material_override = _mat(false, Color(0.55, 0.52, 0.42)); add_child(smi)
	for side in [-1, 1]:
		var p := PlaneMesh.new(); p.size = Vector2(40, 60)
		var m := MeshInstance3D.new(); m.mesh = p
		m.position = Vector3(20, SEA_FLOOR + 0.04, side * (z0 * -1 + 30.0 - 0.05))
		m.material_override = _mat(false, Color(0.55, 0.52, 0.42)); add_child(m)
	var land := PlaneMesh.new(); land.size = Vector2(60, 140)
	var lmi := MeshInstance3D.new(); lmi.mesh = land; lmi.position = Vector3(x0 - 30.0 + 0.05, 0.25, 0)
	lmi.material_override = _mat(false, Color(0.5, 0.52, 0.3)); add_child(lmi)

func _build_walls() -> void:
	# Invisible walls at the strip's edges, like the game's edge walls.
	var x1 := x0 + (nx - 1) * step; var z1 := z0 + (nz - 1) * step
	var body := StaticBody3D.new(); body.name = "Walls"; body.collision_layer = 2; add_child(body)
	var cx := (x0 + x1) / 2; var cz := (z0 + z1) / 2
	for w in [[Vector3(x0 - 0.5, 0, cz), Vector3(1, 40, z1 - z0 + 2)], [Vector3(x1 + 0.5, 0, cz), Vector3(1, 40, z1 - z0 + 2)],
			[Vector3(cx, 0, z0 - 0.5), Vector3(x1 - x0 + 2, 40, 1)], [Vector3(cx, 0, z1 + 0.5), Vector3(x1 - x0 + 2, 40, 1)]]:
		var box := BoxShape3D.new(); box.size = w[1]
		var cs := CollisionShape3D.new(); cs.shape = box; cs.position = w[0]; body.add_child(cs)
