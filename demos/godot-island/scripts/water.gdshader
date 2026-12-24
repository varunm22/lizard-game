shader_type spatial;
render_mode blend_mix, depth_draw_never, cull_disabled, unshaded;
// The game's sea look: pale see-through turquoise in the shallows, deep blue out past the shelf,
// a lace of foam where it meets the shore, and a slow swell of glints.
varying float depth;
varying vec3 wpos;
uniform vec3 shallow = vec3(0.42, 0.86, 0.82);
uniform vec3 deep = vec3(0.16, 0.5, 0.66);

void vertex() {
	depth = COLOR.r;
	wpos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
	vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
	return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

void fragment() {
	float d = smoothstep(0.0, 0.25, depth);
	vec3 c = mix(shallow, deep, d);
	float a = mix(0.35, 0.82, d);
	float t = TIME * 0.25;
	float n = noise(wpos.xz * 0.9 + vec2(t, t * 0.6)) * 0.6 + noise(wpos.xz * 2.3 - vec2(t * 0.7, t)) * 0.4;
	float glint = step(0.78, n) * 0.5;
	float foam = (1.0 - smoothstep(0.0, 0.03, depth)) * step(0.45, noise(wpos.xz * 4.0 + vec2(0.0, t * 2.0)));
	c = mix(c, vec3(0.93, 0.98, 1.0), max(foam * 0.75, glint));
	if (!FRONT_FACING) { c = mix(c, deep, 0.5); a = 0.6; }
	ALBEDO = c;
	ALPHA = max(a, max(0.8 * foam, glint));
}
