shader_type spatial;
render_mode cull_disabled, specular_disabled;
uniform vec2 wind;
uniform vec3 foot;
uniform vec3 pulse;

void vertex() {
	vec3 base = MODEL_MATRIX[3].xyz;
	float phase = dot(base.xz, vec2(1.8, 0.85));
	float gust = 0.6 + 0.42 * sin(TIME * 2.4 - phase) + 0.2 * sin(TIME * 4.0 - phase * 3.1);
	VERTEX.y = (1.0 - UV.y) * (0.14 + 0.055 * sin(phase * 8.0));
	VERTEX.x += dot(wind, INV_VIEW_MATRIX[0].xz) * gust * VERTEX.y * 0.5;
	vec2 away = base.xz - foot.xy;
	float bend = foot.z * (1.0 - smoothstep(0.05, 0.52, length(away)));
	VERTEX.x += sign(dot(away, INV_VIEW_MATRIX[0].xz)) * bend * VERTEX.y * 0.72;
	vec2 radial = base.xz - pulse.xy;
	float ring = pulse.z * (1.0 - smoothstep(0.0, 0.52, abs(length(radial) - 2.4 * (1.0 - pulse.z))));
	VERTEX.x += sign(dot(radial, INV_VIEW_MATRIX[0].xz)) * ring * VERTEX.y;
	VERTEX.y *= 1.0 - max(bend, ring) * 0.52;
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], vec4(0.,1.,0.,0.), INV_VIEW_MATRIX[2], vec4(base, 1.0));
	NORMAL = vec3(0.0, 1.0, 0.0);
}

void fragment() {
	vec2 p = floor(UV * vec2(8., 6.));
	// 三片不同高度的折线叶，底边留出负空间。
	bool left = p.y >= 2. && p.x == 1. + floor((p.y - 2.) * 0.55);
	bool middle = p.x == 4. - step(3., p.y);
	bool right = p.y >= 1. && p.x == 7. - floor(p.y * 0.6);
	if (!left && !middle && !right && !(p.y == 5. && p.x == 4.)) { discard; }
	ALBEDO = mix(vec3(0.55,0.72,0.21), vec3(0.23,0.43,0.09), p.y / 5.0);
}
