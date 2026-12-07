shader_type canvas_item;
render_mode unshaded;

// All regions use the backdrop image's UVs, so they follow the texture when the screen crops it.
uniform vec2 canopy_bounds = vec2(0.02, 0.35);
uniform bool use_canopy_mask = false;
uniform sampler2D canopy_mask : hint_default_black, filter_linear, repeat_disable;
uniform sampler2D foreground_grass_mask : hint_default_black, filter_linear, repeat_disable;
uniform vec2 trunk_bounds = vec2(0.0);
uniform float canopy_sway : hint_range(0.0, 0.025, 0.001) = 0.008;
uniform float foreground_sway : hint_range(0.0, 0.025, 0.001) = 0.004;
// Two shaft centers at mid-height, followed by their horizontal slope.
uniform vec3 shafts = vec3(0.30, 0.60, 0.25);
uniform float sunlight : hint_range(0.0, 0.3, 0.01) = 0.12;
uniform float mote_strength : hint_range(0.0, 1.0, 0.05) = 0.55;

float soft_band(float value, vec2 bounds, float feather) {
	return smoothstep(bounds.x - feather, bounds.x, value)
		* (1.0 - smoothstep(bounds.y, bounds.y + feather, value));
}

float foliage_mask(vec3 rgb) {
	// Green and olive foliage move. Sky, bark, rock and the open dirt stay anchored.
	float green_blue = smoothstep(0.025, 0.12, rgb.g - rgb.b);
	float green_red = 1.0 - smoothstep(0.015, 0.095, rgb.r - rgb.g);
	return green_blue * green_red;
}

float hash_cell(vec2 cell) {
	return fract(sin(dot(cell, vec2(43.37, 91.63))) * 43758.5453);
}

float drifting_mote(vec2 uv, float time) {
	const vec2 grid_size = vec2(16.0, 9.0);
	vec2 position = uv * grid_size - vec2(time / 15.0, -time / 20.0);
	vec2 cell = mod(floor(position), grid_size);
	float seed = hash_cell(cell);
	vec2 center = vec2(0.5) + 0.22 * vec2(
		sin(time * TAU / 8.0 + seed * TAU), cos(time * TAU / 12.0 + seed * TAU)
	);
	float distance_to_center = length(fract(position) - center);
	float halo = 1.0 - smoothstep(0.009, 0.044, distance_to_center);
	float twinkle = 0.50 + 0.50 * sin(time * TAU / 5.0 + seed * TAU);
	return halo * twinkle * step(0.63, seed);
}

void fragment() {
	vec2 uv = UV;
	vec4 base = texture(TEXTURE, uv);
	float edges = soft_band(uv.x, vec2(0.07, 0.93), 0.07);
	float canopy = soft_band(uv.y, canopy_bounds, 0.05);
	if (use_canopy_mask) {
		canopy = texture(canopy_mask, uv).r;
	}
	if (trunk_bounds.y > trunk_bounds.x) {
		canopy *= 1.0 - soft_band(uv.x, trunk_bounds, 0.045);
	}
	float leaf_gust = sin(TIME * TAU / 8.0 - uv.x * 26.0 + uv.y * 15.0);
	if (use_canopy_mask) {
		// One slow gust crosses the crowns, with the mask anchoring their lower edge.
		leaf_gust = sin(TIME * TAU / 6.0 - uv.x * 8.0 + uv.y * 3.0);
	}
	float grass = texture(foreground_grass_mask, uv).r;
	// A broad gust passes through the painted grass patches, with the edges held in place.
	float grass_gust = sin(TIME * TAU / 6.0 - uv.x * 7.0);
	float sway = edges * (canopy * canopy_sway * leaf_gust + grass * foreground_sway * grass_gust);
	vec2 shifted_uv = clamp(uv - vec2(sway, 0.22 * sway), vec2(0.0), vec2(1.0));
	vec4 shifted = texture(TEXTURE, shifted_uv);
	float foliage = min(foliage_mask(base.rgb), foliage_mask(shifted.rgb));
	float grass_weight = min(grass, texture(foreground_grass_mask, shifted_uv).r) * foliage;
	float vegetation = canopy > 0.0 ? foliage : grass_weight;
	if (use_canopy_mask) {
		// Keep both ends of the warp inside the painted foliage, away from exposed bark.
		float sampled_canopy = texture(canopy_mask, shifted_uv).r;
		float canopy_weight = smoothstep(0.0, 0.5, min(canopy, sampled_canopy));
		vegetation = max(grass_weight, canopy_weight);
	}
	vec3 color = mix(base.rgb, shifted.rgb, vegetation);

	// A slow variation following the painted light shafts and the ground they reach.
	float shaft_x = uv.x - (uv.y - 0.5) * shafts.z;
	float drift = 0.028 * sin(TIME * TAU / 16.0);
	float left = 1.0 - smoothstep(0.012, 0.132, abs(shaft_x - shafts.x - drift));
	float right = 1.0 - smoothstep(0.012, 0.132, abs(shaft_x - shafts.y + drift));
	float lit_area = max(left, right) * soft_band(uv.y, vec2(0.18, 0.72), 0.12) * edges;
	float pulse = 0.54 + 0.46 * sin(TIME * TAU / 12.0 + uv.y * 3.0);
	color = mix(color, vec3(1.0, 0.91, 0.65), lit_area * pulse * sunlight);

	float motes = drifting_mote(uv, TIME) * soft_band(uv.y, vec2(0.28, 0.69), 0.12) * edges;
	color = mix(color, vec3(1.0, 0.92, 0.62), motes * (0.35 + 0.65 * lit_area) * mote_strength);
	COLOR = vec4(color, base.a);
}
