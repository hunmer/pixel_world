shader_type spatial;
render_mode unshaded, cull_back, depth_draw_never, fog_disabled;
uniform int landscape;
uniform float night;
varying vec3 world;
varying float face;

float grain(vec2 p) {
	vec3 v = fract(p.xyx * vec3(0.1031,0.1030,0.0973));
	v += dot(v,v.yzx+33.33);
	return fract((v.x+v.y)*v.z);
}

void vertex() {
	world = (MODEL_MATRIX * vec4(VERTEX,1.)).xyz;
	face = MODEL_MATRIX[2].x;
}

void fragment() {
	vec2 p = floor(vec2(world.x+world.z, -world.y) * 28.);
	float chip = grain(p);
	float seam = floor((p.x + 1.5*sin(p.y*0.31)) / 6.);
	float bed = grain(vec2(seam, 4.));
	float row = floor((p.y+floor(bed*5.))/8.);
	float cut = grain(vec2(seam, row));
	float value = 0.61 + 0.27*cut + 0.22*bed + 0.09*chip + face*0.085;
	if (mod(p.y+floor(bed*5.),8.) < 1. && cut < 0.62) { value *= 0.70; }
	vec3 rock = vec3(0.31,0.26,0.24);
	vec3 fog = vec3(0.13,0.245,0.26);
	if (landscape == 1) {
		rock = vec3(0.55,0.31,0.18);
		fog = vec3(0.54,0.32,0.21);
	} else if (landscape == 2) {
		rock = vec3(0.34,0.40,0.48);
		fog = vec3(0.35,0.49,0.63);
	} else if (landscape == 3) {
		fog = vec3(0.27,0.18,0.16);
	}
	float depth = UV.y + (bed-0.5)*0.14 + 0.035*sin(p.x*0.12);
	float mist = smoothstep(0.04,0.66,depth);
	ALBEDO = mix(rock * value, fog, mist) * mix(vec3(1.),vec3(0.20,0.26,0.41),night);
	ALPHA = 1.0 - smoothstep(0.12,0.87,depth);
}
