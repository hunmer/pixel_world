shader_type spatial;
render_mode unshaded, blend_add, cull_disabled, depth_draw_never;
uniform vec2 wind;
uniform float night;

void vertex() {
	vec3 origin = MODEL_MATRIX[3].xyz;
	VERTEX.y += 1.3;
	VERTEX.x += 0.45 - UV.y * 0.85 + wind.x * 0.06;
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(origin, 1.));
}

void fragment() {
	float x = UV.x + sin(TIME * 0.52) * 0.04;
	float halo = 1.0 - smoothstep(0.0, 0.44, abs(x - 0.5));
	float shafts = 0.36 + 0.64 * pow(abs(sin(15.0*x + sin(41.0*x))), 4.);
	ALBEDO = vec3(1.,0.88,0.57);
	ALPHA = halo * shafts * sin(UV.y * 3.14159) * 0.13;
	ALBEDO *= mix(vec3(1.), vec3(0.), night);
}
