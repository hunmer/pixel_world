shader_type spatial;
render_mode cull_disabled, unshaded, depth_draw_never;
uniform vec2 wind;
varying float fade;

void vertex() {
	vec3 pos = MODEL_MATRIX[3].xyz;
	float t = fract(TIME * 0.43 + dot(pos.xz, vec2(1.67,0.36)));
	pos.xz += wind * (t - 0.5);
	pos.y += 0.075 + 0.086 * sin(t*3.14);
	fade = 0.54 * sin(t*3.14);
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(pos,1.));
}

void fragment() {
	ALBEDO = vec3(0.94,0.84,0.69);
	ALPHA = fade;
}
