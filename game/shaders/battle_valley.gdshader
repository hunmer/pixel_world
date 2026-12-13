shader_type canvas_item;
render_mode unshaded;
uniform int landscape = 0;
uniform float night;
uniform float overcast;
uniform vec2 view_offset;

float hash1(float n) {
	return fract(sin(n * 12.9898) * 4375.854);
}

float noise1(float x) {
	float u = fract(x);
	return mix(hash1(floor(x)),hash1(floor(x)+1.),u*u*(3.-2.*u));
}

float mountain(float x) {
	return noise1(x) * 0.14 + noise1(x*3.9) * 0.055 + noise1(x*17.3) * 0.018 + noise1(x*68.) * 0.007;
}

// 单行树冠轮廓。离镜头越近，针叶树分枝越清晰。
float pines(float x, float y, float scale) {
	float seed = hash1(floor(x*scale));
	float center = 0.5 + 0.17 * (hash1(floor(x*scale) + 17.) * 2. - 1.);
	float grove = smoothstep(0.16,0.72,noise1(x*scale*0.21));
	float h = (0.43 + (1.05 + 2.55 * seed) * grove) / scale;
	float branch = abs(fract(x*scale) - center);
	float taper = clamp(1.0 + y/h, 0., 1.);
	float width = taper * (0.7 - 0.32 * fract(-y * 5.0 / h));
	return max(step(branch, width) * step(-h, y), step(0., y));
}

// 三排交错屋顶、钟楼尖顶和夜间窗灯。
vec3 rooftops(vec3 behind, float x, float y, float k) {
	float u = x * (18. - 5.*k);
	float seed = hash1(floor(u) + 41.);
	float w = abs(fract(u) - 0.5);
	float tower = step(0.85, seed);
	float sill = 0.38 + 0.15*k + 0.055*noise1(x*4.) - 0.075*seed;
	float eave = sill - tower*0.05;
	float roof = eave - (0.5-w) * (0.09 + tower*0.21);
	if (y < roof) { return behind; }
	vec3 wall = mix(vec3(0.58,0.43,0.35), vec3(0.055,0.08,0.15), night);
	wall *= (0.78 + 0.24*seed) * (1.-0.22*k);
	if (y < eave) {
		return wall * (fract(u) < 0.5 ? vec3(1.07,0.78,0.76) : vec3(0.57,0.53,0.68));
	}
	vec2 window = vec2(fract(u*4.),fract((y-eave)*32.));
	if (y < sill+0.09 && abs(window.x-0.5)<0.18 && abs(window.y-0.5)<0.22) {
		return mix(wall*0.52,vec3(1.,0.67,0.27),night*step(0.42,hash1(floor(u*4.)+floor(y*32.))));
	}
	return wall;
}

void fragment() {
	float ratio = SCREEN_PIXEL_SIZE.y / SCREEN_PIXEL_SIZE.x;
	vec2 uv = floor(UV * vec2(ratio,1.) * 320.) / 320.;
	float y = uv.y - view_offset.y;
	float x = uv.x + view_offset.x;
	vec3 haze = mix(vec3(1.,0.825,0.61), vec3(0.30,0.39,0.60), night);
	vec3 sky = mix(vec3(0.31,0.58,0.72),vec3(0.042,0.071,0.19),night);
	bool desert = landscape == 1;
	bool alpine = landscape == 2;
	if (desert) {
		haze = mix(vec3(1.,0.80,0.50),vec3(0.43,0.29,0.46),night);
		sky = mix(vec3(0.49,0.70,0.76),vec3(0.09,0.06,0.21),night);
	} else if (alpine) {
		haze = mix(vec3(0.91,0.96,1.),vec3(0.31,0.49,0.67),night);
		sky = mix(vec3(0.29,0.52,0.75),vec3(0.03,0.09,0.23),night);
	}
	vec3 c = mix(sky, haze, smoothstep(-0.09,0.31,y));
	float stars = step(0.998, hash1(floor(uv.x*320.) + floor(y*320.)*719.));
	c += vec3(0.63,0.78,1.) * stars * night * (1.-smoothstep(0.07,0.28,y));
	vec2 sun = uv - vec2(ratio*0.19 - view_offset.x*0.09,0.155+view_offset.y);
	float d = length(sun);
	vec3 glow = mix(vec3(1.,0.69,0.30),vec3(0.29,0.52,0.9),night);
	c += glow * (0.55 - 0.34*night) * exp(-d*10.);
	c = mix(c,mix(vec3(1.,0.99,0.81),vec3(0.82,0.96,1.),night),1.0-step(0.037,d));
	float cloud_x = x * 4. - TIME * 0.024;
	float cloud = noise1(cloud_x) + 0.3 * noise1(cloud_x*5.) + 0.12 * noise1(cloud_x*19.);
	float streaks = abs(y - 0.155 + 0.022 * sin(x*9.) + 0.035 * noise1(y*140.));
	float wisps = step(streaks, (cloud-0.4)*0.08);
	c = mix(c, haze, wisps * 0.43 * smoothstep(0.025,0.10,d));
	float far_line = 0.35 - mountain(x*3.3+6.);
	float middle = 0.445 - mountain((x+view_offset.x*0.6)*4.6+61.);
	if (alpine) {
		far_line -= 0.125 * abs(sin(x*9.5 + noise1(x*4.)));
		middle -= 0.073 * abs(sin(x*13.));
	}
	if (desert) {
		far_line = 0.30 - floor(noise1(x*5.0)*4.) * 0.026 - noise1(x*65.)*0.009;
		middle = 0.38 - noise1(x*4.)*0.09;
	}
	if (y >= far_line) {
		vec3 stone = mix(vec3(0.48,0.58,0.64),vec3(0.12,0.17,0.34),night);
		if (desert) { stone = mix(vec3(0.78,0.39,0.25),vec3(0.26,0.15,0.26),night); }
		c = mix(stone,haze,0.17 + 0.58 * smoothstep(0.,0.16,y-far_line));
		if (alpine && y < far_line + 0.035 + noise1(x*61.)*0.055) {
			c = mix(haze,stone,0.38*step(0.5,noise1(x*27.)));
		}
		if (y < 0.205 + noise1(x*85.)*0.045) { c = mix(c,haze,0.57); }
	}
	if (y >= middle) {
		c = mix(vec3(0.26,0.46,0.50),vec3(0.07,0.12,0.24),night);
		if (alpine) { c = mix(vec3(0.36,0.54,0.71),vec3(0.10,0.18,0.33),night); }
		if (desert) { c = mix(vec3(0.78,0.48,0.27),vec3(0.19,0.12,0.22),night); }
		c = mix(c,haze,0.47*smoothstep(0.,0.13,y-middle));
	}
	// 谷地水汽和三层林线。
	for (int i = 0; i < 3; i++) {
		float k = float(i);
		float tx = x + view_offset.x*(0.8 + k*0.6) + k*15.;
		float base = 0.50 + k*0.18 - 0.12*noise1(tx*4.) + 0.032*sin(tx*12.);
		if (desert) {
			float ridge = 0.45 + 0.17*k + sin(tx*5.)*0.055 - noise1(tx*3.)*0.11;
			if (y >= ridge) {
				float lee = smoothstep(-0.2,0.2,cos(tx*5.));
				c = mix(vec3(0.69,0.34,0.20),vec3(1.,0.75,0.41),lee);
				c = mix(c,vec3(0.18,0.12,0.25),night)*(1.-0.16*k);
				c *= 1.-0.19*smoothstep(0.,0.14,y-ridge);
			}
			continue;
		}
		if (landscape == 3) {
			c = rooftops(c, tx, y, k);
			continue;
		}
		float scale = 75.-k*27.;
		float mask = pines(tx, y-base, scale);
		float understory = pines(tx+0.72, y-base-0.021, 1.36*scale);
		mask = max(mask, understory);
		vec3 forest = mix(vec3(0.15,0.34,0.355), vec3(0.026,0.077,0.14),night);
		if (alpine) {
			forest = mix(vec3(0.26,0.41,0.56),vec3(0.05,0.12,0.22),night);
			forest = mix(forest,haze,0.57*smoothstep(0.,0.07,y-base));
		}
		forest *= 1.0 - k*0.21;
		forest = mix(forest,haze,(0.29-0.11*k)*smoothstep(-0.01,0.13,y-base));
		c = mix(c,forest,mask);
	}
	float shade = smoothstep(0.24,1.,uv.y);
	c = mix(c, vec3(0.035,0.075,0.12), shade * 0.54);
	c = mix(c, mix(c,vec3(dot(c,vec3(0.28,0.57,0.15))),0.60)*0.77,overcast);
	COLOR = vec4(c,1.);
}
