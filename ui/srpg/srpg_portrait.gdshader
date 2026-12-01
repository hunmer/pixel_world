shader_type canvas_item;
render_mode unshaded;

void fragment() {
	vec4 source = texture(TEXTURE, UV);
	float radius = length(UV * 2.0 - vec2(1.0));
	float mask = 1.0 - smoothstep(0.94, 1.0, radius);
	COLOR = vec4(source.rgb, source.a * mask);
}
