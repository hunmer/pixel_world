shader_type spatial;
render_mode cull_disabled, unshaded, depth_draw_never;
uniform bool snow;
uniform vec2 wind;

void vertex() {
	vec3 pos = MODEL_MATRIX[3].xyz;
	float seed = fract(sin(dot(pos.xz,vec2(83.6,23.7))) * 323.73);
	float t = fract(seed + TIME * (snow ? 0.23 : 1.72));
	pos.y += 2.7 * (1.0 - t);
	pos.xz += wind * (t - 0.5) * 0.55 + vec2(seed,fract(seed*12.)) * 0.48 - 0.24;
	if (snow) {
		pos.x += 0.18 * sin(t*8. + seed*6.);
		VERTEX.y *= 0.3;
	} else {
		VERTEX.x = VERTEX.x * 0.24 - VERTEX.y * dot(wind,INV_VIEW_MATRIX[0].xz) * 0.2;
	}
	VERTEX.xy *= smoothstep(0.,0.07,t) * (1. - smoothstep(0.89,1.,t));
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], vec4(pos,1.));
}

void fragment() {
	ALBEDO = snow ? vec3(1.) : vec3(0.62,0.77,1.);
	ALPHA = snow ? 0.76 : 0.43;
}
