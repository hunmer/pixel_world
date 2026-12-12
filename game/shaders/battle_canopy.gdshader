shader_type spatial;
render_mode cull_disabled, specular_disabled;

uniform sampler2D leaves : source_color, filter_nearest, repeat_disable;
uniform vec2 wind;

void vertex() {
	vec3 origin = MODEL_MATRIX[3].xyz;
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(origin, 1.0));
	MODELVIEW_NORMAL_MATRIX = mat3(MODELVIEW_MATRIX);
}

void fragment() {
	float phase = dot(NODE_POSITION_WORLD.xz, vec2(1.2, 0.72));
	float sway = sin(TIME * 1.7 - phase) + 0.32 * sin(TIME * 3.9 + phase + UV.y * 17.0);
	float tip = smoothstep(0.22, 0.9, 1.0 - UV.y);
	float drift = dot(wind, INV_VIEW_MATRIX[0].xz);
	vec2 uv = UV;
	uv.x -= tip * (drift + length(wind) * sway) * 1.45 / float(textureSize(leaves, 0).x);
	if (uv.x < 0.0 || uv.x > 1.0) { discard; }
	vec4 pixel = texture(leaves, uv) * COLOR;
	ALBEDO = pixel.rgb;
	ALPHA = pixel.a;
	ALPHA_SCISSOR_THRESHOLD = 0.1;
}
