shader_type spatial;
render_mode unshaded, cull_disabled, blend_add, depth_draw_never;
uniform vec2 wind;
uniform float night;
varying float lightness;

void vertex() {
	vec3 pos = MODEL_MATRIX[3].xyz;
	float a = dot(pos.xz, vec2(7.34, 13.54)) + TIME * 0.67;
	pos.y += 0.63 + 0.39 * sin(a * 0.64);
	pos.xz += vec2(sin(a), cos(a * 0.71)) * 0.28 + wind * sin(0.42 * a) * 0.3;
	lightness = 0.26 + 0.24 * cos(a * 1.62);
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(pos,1.));
}

void fragment() {
	ALBEDO = vec3(1.,0.91,0.58);
	ALPHA = lightness;
	ALBEDO *= mix(vec3(1.), vec3(0.), night);
}
