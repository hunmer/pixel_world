shader_type spatial;
render_mode cull_disabled, specular_disabled;
uniform sampler2D tiles : source_color, filter_nearest;
uniform vec2 wind;
varying vec2 ground_xz;

void vertex() {
	ground_xz = (MODEL_MATRIX * vec4(VERTEX,1.)).xz;
}

void fragment() {
	vec2 p = ground_xz * 0.83 - TIME * vec2(0.17, 0.06) + wind * 0.13;
	float cloud = sin(p.x) + sin(p.y * 1.32 + sin(p.x * 0.8)) + 0.42 * cos(p.x * 2.2 + p.y);
	vec4 pixel = texture(tiles, UV) * COLOR;
	ALBEDO = pixel.rgb * mix(vec3(1.), vec3(0.79,0.83,0.89), smoothstep(0.1, 1.8, cloud));
	ALPHA = pixel.a;
	ALPHA_SCISSOR_THRESHOLD = 0.1;
}
