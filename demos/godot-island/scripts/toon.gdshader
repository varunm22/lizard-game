shader_type spatial;
// The game's bold cel look (src/render/toon.ts): Three's toon ramp, lit or shaded with a hard edge
// where N.L crosses about 0.17, the shaded band at 22% of the sun; vertex colours.
uniform vec4 tint : source_color = vec4(1.0);
uniform bool use_vertex = true;
uniform bool use_instance = false;

void fragment() {
	vec3 c = tint.rgb;
	if (use_vertex || use_instance) c *= COLOR.rgb;
	ALBEDO = c;
	ROUGHNESS = 1.0;
	SPECULAR = 0.0;
}

void light() {
	float ndl = dot(NORMAL, LIGHT) * 0.5 + 0.5;
	float band = mix(0.22, 1.0, smoothstep(0.575, 0.59, ndl));
	float lit = band * mix(0.22, 1.0, smoothstep(0.35, 0.6, ATTENUATION));
	DIFFUSE_LIGHT += LIGHT_COLOR / PI * lit;
}
