shader_type spatial;
render_mode unshaded, depth_test_disabled, depth_draw_never, cull_disabled, blend_mix, fog_disabled;
// Ink lines from depth: darken where the linear depth jumps against its neighbours (silhouettes and
// creases), fixed world size, fading out by 2.5 m (25 units), like the game's CelRenderer pass.
uniform sampler2D depth_tex : hint_depth_texture, filter_nearest;

void vertex() {
	POSITION = vec4(VERTEX.xy, 1.0, 1.0);
}

float lin(vec2 uv, mat4 inv) {
	float d = texture(depth_tex, uv).r;
	vec4 ndc = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
	vec4 v = inv * ndc;
	return -v.z / v.w;
}

void fragment() {
	vec2 px = 1.0 / VIEWPORT_SIZE;
	float c = lin(SCREEN_UV, INV_PROJECTION_MATRIX);
	float w = clamp(1.2 / max(c, 0.3), 0.6, 2.0);
	float m = 0.0;
	for (int i = 0; i < 4; i++) {
		vec2 o = vec2(i == 0 ? 1.0 : i == 1 ? -1.0 : 0.0, i == 2 ? 1.0 : i == 3 ? -1.0 : 0.0) * w * px;
		float n = lin(SCREEN_UV + o, INV_PROJECTION_MATRIX);
		m = max(m, (n - c) / c);
	}
	float ink = smoothstep(0.06, 0.16, m) * (1.0 - smoothstep(18.0, 25.0, c));
	ALBEDO = vec3(0.08, 0.07, 0.07);
	ALPHA = ink * 0.85;
}
