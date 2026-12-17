// Continuous, incommensurate warps and a second scan scale break a material's
// repeat lattice. Translate sample coordinates to keep tangent-space normals aligned.
export const SURFACE_SAMPLING = /* glsl */ `
vec2 surfaceWarp(vec2 p) {
  vec2 a = vec2(dot(p, vec2(0.67, 0.31)), dot(p, vec2(-0.28, 0.87)));
  vec2 b = vec2(dot(p, vec2(0.19, -0.29)), dot(p, vec2(0.41, 0.13)));
  return p + 0.63*sin(a + vec2(0.7, 2.4)) + 0.83*sin(b + vec2(1.8, 0.2));
}

vec4 sampleSurface(sampler2D scan, vec2 uv) {
  vec2 p = surfaceWarp(uv);
  float blend = 0.5 + 0.36*sin(dot(uv, vec2(0.11, 0.147)) + 0.8*sin(uv.y*0.23));
  vec4 first = texture(scan, p);
  vec4 alternate = texture(scan, surfaceWarp(uv*0.731 + vec2(9.17, 3.64)));
  return mix(first, alternate, blend);
}
`;
