shader_type spatial;
render_mode cull_disabled, unshaded;
uniform vec2 wind;
uniform float night;
varying flat float seed;

void vertex() {
	vec3 pos = MODEL_MATRIX[3].xyz;
	seed = fract(sin(dot(pos.xz, vec2(45.8, 9.21))) * 423.7);
	float t = fract(TIME * (0.105 + 0.042 * seed) + seed);
	float a = t * 12.0 + seed * 6.28;
	pos.xz += wind * t * 0.58 + vec2(sin(a),cos(a)) * 0.16;
	pos.y -= t * 0.95;
	VERTEX.xy *= smoothstep(0., 0.09, t) * (1. - smoothstep(0.67, 0.9, t));
	VERTEX.x *= cos(2.0 * a);
	VERTEX.xy = mat2(vec2(cos(a), sin(a)), vec2(-sin(a), cos(a))) * VERTEX.xy;
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(pos,1.));
}

void fragment() {
	if (abs(UV.x - 0.5) + abs(UV.y - 0.5) > 0.72) { discard; }
	ALBEDO = seed > 0.72 ? vec3(1.,0.56,0.56) : mix(vec3(0.45,0.63,0.12), vec3(0.95,0.58,0.15),seed);
	ALBEDO *= mix(vec3(1.), vec3(0.18,0.24,0.34), night);
}
