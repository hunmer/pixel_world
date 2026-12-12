shader_type spatial;
render_mode unshaded, blend_add, cull_disabled, depth_draw_never;
uniform vec2 wind;
uniform float night;
varying vec2 stream;

void vertex() {
	VERTEX = VERTEX.xzy;
	stream = (MODEL_MATRIX * vec4(VERTEX, 1.)).xz;
}

void fragment() {
	vec2 p = floor(stream * 32.) / 32.;
	float wave = sin(p.y * 53. + 1.7 * sin(7.2*p.x - TIME) + TIME * 1.5);
	float crest = sin(p.x * 12. - TIME * 2.3 + sin(p.y * 23.));
	ALBEDO = vec3(0.72,0.93,1.);
	ALPHA = (0.055 + smoothstep(1.46,1.99,wave + crest)) * (0.37 + 0.14 * length(wind));
	ALBEDO *= mix(vec3(1.), vec3(0.22,0.42,0.72), night);
}
