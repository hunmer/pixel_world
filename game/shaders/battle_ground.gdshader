shader_type spatial;
render_mode cull_disabled, specular_disabled;
uniform sampler2D tiles : source_color, filter_nearest;
uniform vec2 wind;
uniform bool meadow = false;
uniform int drift = 0;
varying vec2 ground_xz;
varying float face_up;

float hash_cell(vec2 p) {
	vec3 v = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
	v += dot(v, v.yzx + 33.33);
	return fract((v.x + v.y) * v.z);
}

float patches(vec2 p) {
	vec2 c = floor(p);
	vec2 f = smoothstep(vec2(0.), vec2(1.), fract(p));
	return mix(mix(hash_cell(c), hash_cell(c+vec2(1,0)), f.x),
		mix(hash_cell(c+vec2(0,1)), hash_cell(c+vec2(1,1)), f.x), f.y);
}

// 世界像素采样。大块明暗、破碎的泥土边缘和成簇野花共用同一坐标。
vec3 meadow_color(vec2 world) {
	vec2 px = floor(world * 32.0);
	vec2 p = px / 32.0;
	float grain = hash_cell(px);
	float field = patches(p * 0.82) * 0.66 + patches(p * 3.3) * 0.26 + grain * 0.08;
	float tone = floor(field * 8.) / 7.;
	vec3 grass = mix(vec3(0.18,0.39,0.21), vec3(0.78,0.83,0.33), tone);
	if (field < 0.24) {
		grass = mix(vec3(0.46,0.35,0.20), vec3(0.73,0.59,0.31), floor(grain*4.) / 4.);
	} else {
		vec2 tuft = floor(px / 5.);
		vec2 pos = mod(px,5.);
		float seed = hash_cell(tuft + 62.);
		if (seed > 0.74 && pos.x == 2. && pos.y >= 2.) {
			grass *= vec3(0.70,0.79,0.68);
		}
		if (seed > 0.90 && field > 0.48 && abs(pos.x-2.) + abs(pos.y-1.) <= 1.) {
			grass = seed > 0.96 ? vec3(1.,0.73,0.21) : vec3(1.,0.94,0.75);
		}
	}
	return grass;
}

void vertex() {
	face_up = NORMAL.y;
	ground_xz = (MODEL_MATRIX * vec4(VERTEX,1.)).xz;
}

void fragment() {
	vec2 p = ground_xz * 0.83 - TIME * vec2(0.17, 0.06) + wind * 0.13;
	float cloud = sin(p.x) + sin(p.y * 1.32 + sin(p.x * 0.8)) + 0.42 * cos(p.x * 2.2 + p.y);
	vec4 pixel = texture(tiles, UV) * COLOR;
	if (meadow && face_up > 0.9) {
		pixel.rgb = meadow_color(ground_xz) * COLOR.rgb;
	} else if (drift != 0 && face_up > 0.9) {
		vec2 pos = floor(ground_xz * 32.) / 32.;
		float bank = patches(pos * 1.45);
		float t = floor(bank * 6.) / 6.;
		if (drift == 1) {
			float ripple = sin(pos.y * 26. + pos.x * 9. + bank * 8.);
			t += 0.13 * step(0.77,ripple);
			pixel.rgb *= mix(vec3(0.80,0.57,0.39),vec3(1.,0.91,0.74),t);
		} else {
			pixel.rgb *= mix(vec3(0.63,0.76,0.90),vec3(0.99,1.,1.),t);
		}
	}
	ALBEDO = pixel.rgb * mix(vec3(1.), vec3(0.79,0.83,0.89), smoothstep(0.1, 1.8, cloud));
	ALPHA = pixel.a;
	ALPHA_SCISSOR_THRESHOLD = 0.1;
}
