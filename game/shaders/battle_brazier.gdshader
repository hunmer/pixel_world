shader_type spatial;
render_mode unshaded, cull_disabled;
uniform vec2 wind;
uniform float night;

void vertex() {
	MODELVIEW_MATRIX = VIEW_MATRIX * mat4(INV_VIEW_MATRIX[0], INV_VIEW_MATRIX[1], INV_VIEW_MATRIX[2], MODEL_MATRIX[3]);
}

void fragment() {
	// 原四向图集的底座锚点在中心下方 12 个世界像素。
	vec2 q = floor((UV - 0.5) * vec2(51.2, -51.2) + vec2(0.5, 12.0));
	float x = q.x;
	float y = q.y;
	float w = abs(x);
	float t = floor(TIME * 10.0) * 0.1 + dot(NODE_POSITION_WORLD.xz, vec2(3.7, 9.2));
	vec3 ink = vec3(0.13,0.085,0.105);
	vec3 iron = vec3(0.27,0.25,0.28);
	vec3 brass = vec3(0.81,0.49,0.21);
	vec3 gold = vec3(1.0,0.81,0.42);
	vec3 c = vec3(0.);
	if (y >= 0. && y <= 3. && w <= 4. - floor(y * 0.5)) {
		c = (y == 0. || w == 4.) ? ink : (y == 2. ? vec3(0.56,0.48,0.38) : iron);
	} else if (y >= 4. && y <= 13. && w <= 2.) {
		c = w == 2. ? ink : (x == -1. ? vec3(0.62,0.34,0.15) : vec3(0.34,0.17,0.10));
		if (y == 5. || y == 11.) { c = x < 0. ? gold : brass; }
		if (y == 4. || y == 10.) { c = iron; }
	} else if (y >= 14. && y <= 19. && w <= min(6.,2.+y-14.)) {
		c = (y == 18. || y == 14.) ? brass : iron;
		if (w == 2. || w == 4.) { c = mix(ink,brass,0.6); }
		if (w == min(6.,2.+y-14.) || y == 19.) { c = ink; }
		if (y == 18. && x < -1.) { c = gold; }
	}
	c *= mix(vec3(1.), vec3(0.53,0.57,0.75), night);
	if (y >= 19.) {
		float h = y - 19.;
		float drift = dot(wind, INV_VIEW_MATRIX[0].xz);
		float offset = h * (0.16 * drift + 0.13 * sin(t * 6.2 + h * 0.48));
		float d = abs(x - offset);
		float edge = 4.8 - h * 0.41 + sin(t * 9. + h * 0.77) * 0.7;
		float tongue = abs(x + 3. - offset) + h * 0.28 - 2.1 - 0.5 * sin(t * 7.);
		if (d < edge || tongue < 0.) {
			c = vec3(0.95,0.24,0.055);
			if (d < edge - 0.82) { c = vec3(1.,0.56,0.065); }
			if (d < edge - 1.7 - h * 0.09) { c = vec3(1.,0.85,0.22); }
			if (d + h * 0.51 < 2.35) { c = vec3(1.,1.,0.82); }
		}
		if (h == floor(8. + mod(t*8.,9.)) && x == round(3. + drift*h*0.19 + sin(t*4.))) { c = gold; }
		if (h < 3. && (w == 5. || w == 3.)) { c = w == 5. ? iron : brass; }
	}
	if (c.r == 0.) { discard; }
	ALBEDO = c * COLOR.rgb;
	ALPHA = COLOR.a;
	ALPHA_SCISSOR_THRESHOLD = 0.1;
}
