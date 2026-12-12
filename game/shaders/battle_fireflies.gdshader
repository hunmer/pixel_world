shader_type spatial;
render_mode cull_disabled, unshaded, blend_add, depth_draw_never;
uniform float night;
uniform vec2 wind;
varying float glow;

void vertex() {
	vec3 pos = MODEL_MATRIX[3].xyz;
	float a = TIME * 1.37 + dot(pos.xz, vec2(13.7, -7.95));
	pos.y += 0.38 + 0.19 * cos(a * 1.23);
	pos.xz += 0.32 * vec2(sin(a),cos(a*0.76)) + wind * 0.08;
	glow = night * (0.56 + 0.44 * sin(a * 1.61));
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(pos,1.));
}

void fragment() {
	ALBEDO = vec3(0.86,1.,0.31);
	ALPHA = glow * (1.0 - smoothstep(0.1,0.5,length(UV-0.5)));
}
