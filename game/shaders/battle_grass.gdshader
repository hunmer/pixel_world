shader_type spatial;
render_mode cull_disabled, specular_disabled;
uniform vec2 wind;

void vertex() {
	vec3 base = MODEL_MATRIX[3].xyz;
	float phase = dot(base.xz, vec2(1.8, 0.85));
	float gust = 0.6 + 0.42 * sin(TIME * 2.4 - phase) + 0.2 * sin(TIME * 4.0 - phase * 3.1);
	VERTEX.y = (1.0 - UV.y) * (0.14 + 0.055 * sin(phase * 8.0));
	VERTEX.x += dot(wind, INV_VIEW_MATRIX[0].xz) * gust * VERTEX.y * 0.5;
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], vec4(0.,1.,0.,0.), INV_VIEW_MATRIX[2], vec4(base, 1.0));
	NORMAL = vec3(0.0, 1.0, 0.0);
}

void fragment() {
	vec2 p = floor(UV * vec2(8., 6.));
	float blade = abs(p.x - 3.5);
	if (blade > 1.0 + p.y * 0.4 || (p.y < 3.0 && mod(p.x, 2.0) < 1.0)) { discard; }
	ALBEDO = mix(vec3(0.55,0.72,0.21), vec3(0.15,0.35,0.09), p.y / 5.0);
}
