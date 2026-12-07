shader_type canvas_item;
render_mode unshaded;

uniform float cloud_drift : hint_range(0.0, 0.018, 0.0005) = 0.006;
uniform float flower_sway : hint_range(0.0, 0.005, 0.0005) = 0.002;
uniform float grass_wind : hint_range(0.0, 0.006, 0.0005) = 0.0013;
uniform sampler2D foreground_grass : source_color, filter_linear, repeat_disable;

vec4 grass_tuft(vec2 uv, float time) {
	// Stagger the tufts across the existing foreground fringe in source-image space.
	const float cell_count = 20.0;
	float cell = floor(uv.x * cell_count);
	float seed = fract(sin(cell * 12.9898) * 43758.5453);
	float root_x = (cell + mix(0.33, 0.67, seed)) / cell_count;
	float root_y = mix(0.921, 0.964, fract(seed * 6.71));
	float height = mix(0.021, 0.038, seed);
	float width = height * 0.59;
	float tip_weight = clamp((root_y - uv.y) / height, 0.0, 1.0);
	float gust = sin(time * TAU / 5.0 - root_x * 17.0);
	float tip_offset = grass_wind * gust * tip_weight * tip_weight;
	vec2 sprite_uv = vec2((uv.x - root_x - tip_offset) / width + 0.5, 1.0 - tip_weight);
	if (sprite_uv.x < 0.0 || sprite_uv.x > 1.0 || uv.y > root_y || uv.y < root_y - height) {
		return vec4(0.0);
	}
	vec4 blade = texture(foreground_grass, sprite_uv);
	// Match the warmer olive ramp of the painted grass and blend its roots into the plate.
	float light = smoothstep(0.18, 0.7, blade.g);
	blade.rgb = mix(vec3(0.21, 0.25, 0.08), vec3(0.50, 0.53, 0.22), light);
	blade.a *= 0.72 * smoothstep(0.0, 0.25, tip_weight);
	return blade;
}

// Petal colors in this plate: red/yellow, violet and bright white. Green scenery is excluded.
float petal_mask(vec3 rgb) {
	float warm = smoothstep(0.035, 0.12, rgb.r - rgb.g) * smoothstep(0.38, 0.60, rgb.r);
	float violet = smoothstep(0.045, 0.16, rgb.b - rgb.g) * smoothstep(0.28, 0.48, rgb.r);
	float brightest = max(rgb.r, max(rgb.g, rgb.b));
	float darkest = min(rgb.r, min(rgb.g, rgb.b));
	float white = smoothstep(0.71, 0.86, darkest) * (1.0 - smoothstep(0.12, 0.22, brightest - darkest));
	return max(max(warm, violet), white);
}

void fragment() {
	vec2 uv = UV;
	// Fade to the original image at the sides and before the distant tree line.
	float side_fade = smoothstep(0.0, 0.075, uv.x) * (1.0 - smoothstep(0.925, 1.0, uv.x));
	float sky = 1.0 - smoothstep(0.26, 0.335, uv.y);
	float cloud_offset = sin(TIME * TAU / 90.0) * cloud_drift;
	float gust = 0.72 * sin(TIME * TAU / 5.0 - uv.x * 23.0 + uv.y * 12.0)
		+ 0.28 * sin(TIME * TAU / 8.0 - uv.x * 46.0);

	// Only clouds offset the plate here. Foreground sway is composited separately.
	vec2 cloud_uv = uv - vec2(cloud_offset * sky * side_fade, 0.0);
	vec4 color = texture(TEXTURE, clamp(cloud_uv, vec2(0.0), vec2(1.0)));

	// Limit the effect to the flower beds, then gate both samples so petals cannot drag
	// the original scenery along or smear into the gaps between clusters.
	float far_flowers = smoothstep(0.451, 0.471, uv.y) * (1.0 - smoothstep(0.501, 0.525, uv.y));
	float edge_flowers = 1.0 - smoothstep(0.09, 0.135, min(uv.x, 1.0 - uv.x));
	float side_flowers = edge_flowers * smoothstep(0.529, 0.567, uv.y) * (1.0 - smoothstep(0.713, 0.765, uv.y));
	float flower_bed = max(far_flowers, side_flowers);
	if (flower_bed > 0.0) {
		float flower_offset = flower_sway * gust * flower_bed * side_fade;
		vec4 shifted = texture(TEXTURE, clamp(uv - vec2(flower_offset, 0.0), vec2(0.0), vec2(1.0)));
		float petals = min(petal_mask(color.rgb), petal_mask(shifted.rgb));
		color = mix(color, shifted, petals);
	}
	if (uv.y >= 0.88) {
		vec4 grass = grass_tuft(uv, TIME);
		color.rgb = mix(color.rgb, grass.rgb, grass.a);
	}
	COLOR = color;
}
