shader_type spatial;
render_mode blend_add, unshaded, cull_disabled, depth_draw_never;
uniform vec4 tint : source_color;
uniform float energy;

void vertex() {
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], MODEL_MATRIX[3]);
}

void fragment() {
	float flicker = 0.95 + 0.05*sin(TIME * 11.7 + NODE_POSITION_WORLD.x);
	ALBEDO = tint.rgb;
	ALPHA = min(energy, 3.0) * 0.17 * flicker * pow(max(0.0, 1.0-length(UV-0.5)*2.0), 3.0);
}
