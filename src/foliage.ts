import {
  Color,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type ColorRepresentation,
  type Texture,
} from 'three'
import { seeded } from './batch.js'

/** Shared world-space gusts. Advance once per simulation frame, before any camera draws. */
export class Wind {
  readonly time = { value: 0 }
  readonly velocity = { value: new Vector2(1, 0) }
  readonly offset = { value: new Vector2() }

  advance(dt: number, scrollX = 0, scrollZ = 0) {
    if (!Number.isFinite(dt) || !Number.isFinite(scrollX) || !Number.isFinite(scrollZ))
      throw new RangeError('Wind requires finite time and displacement')
    this.time.value += dt
    this.offset.value.x += scrollX
    this.offset.value.y += scrollZ
  }
}

export interface FoliageOptions {
  wind: Wind
  /** Optional RGBA cutout. Without a texture the strip tapers to a blade. */
  map?: Texture
  cutoff?: number
  base?: ColorRepresentation
  tip?: ColorRepresentation
  /** Displacement in metres at unit wind speed. */
  bend?: number
  /** Additional transmission when viewed toward the light. */
  transmission?: number
  lightDirection?: Vector3
}

export function foliageMaterial(options: FoliageOptions) {
  const {
    wind,
    map,
    base = 0x344526,
    tip = 0xc0cf72,
    bend = 0.2,
    cutoff = 0.42,
    transmission = 0.7,
  } = options
  return new ShaderMaterial({
    side: DoubleSide,
    fog: true,
    defines: map ? { LEAF_MAP: 1 } : {},
    uniforms: {
      ...UniformsUtils.clone(UniformsLib.fog),
      clock: wind.time,
      velocity: wind.velocity,
      windOffset: wind.offset,
      base: { value: new Color(base) },
      tip: { value: new Color(tip) },
      cutout: { value: map ?? null },
      cutoff: { value: cutoff },
      bend: { value: bend },
      lightDirection: { value: (options.lightDirection ?? new Vector3(-1, 1, -1)).clone().normalize() },
      transmission: { value: transmission },
    },
    vertexShader: `
      #include <fog_pars_vertex>
      uniform float clock, bend, transmission;
      uniform vec2 velocity, windOffset;
      uniform vec3 base, tip, lightDirection;
      varying vec2 st;
      varying vec3 tint;
      void main() {
        st = uv;
        mat4 transform = modelMatrix * instanceMatrix;
        vec3 anchor = transform[3].xyz;
        vec3 local = position;
        #ifndef LEAF_MAP
          local.x *= 1. - uv.y * .98;
        #endif
        vec3 p = (transform * vec4(local, 1.)).xyz;
        vec2 field = anchor.xz + windOffset - velocity * clock;
        float wave = sin(dot(field, vec2(.59,.28))) * .46
                   + sin(dot(field, vec2(-1.21,.83)) + anchor.y * 2.) * .24;
        float flutter = sin(dot(field, vec2(3.1,2.7)) + anchor.y * 6.) * .13;
        vec2 shift = velocity * (.48 + wave + flutter) * bend;
        p.xz += shift * uv.y * uv.y;
        float scatter = pow(max(0., dot(normalize(p - cameraPosition), lightDirection)), 5.);
        tint = mix(base, tip, uv.y) * (1. + scatter * transmission) * (1. + .17 * wave);
        #ifdef USE_INSTANCING_COLOR
          tint *= instanceColor;
        #endif
        vec4 mvPosition = viewMatrix * vec4(p, 1.);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform sampler2D cutout;
      uniform float cutoff;
      varying vec2 st;
      varying vec3 tint;
      void main() {
        vec3 c = tint;
        #ifdef LEAF_MAP
          vec4 texel = texture2D(cutout, st);
          if (texel.a < cutoff) discard;
          c *= texel.rgb;
        #endif
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
}

/** Build a batch of rooted strips. Each instance matrix supplies the root and
 * the across/up vectors, including width and height. The caller owns the material. */
export function foliagePatch(
  count: number,
  material: ShaderMaterial,
  place: (index: number, matrix: Matrix4, color: Color) => void,
  segments = 1,
  padding = 1,
) {
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    !Number.isSafeInteger(segments) ||
    segments < 1 ||
    !Number.isFinite(padding) ||
    padding < 0
  )
    throw new RangeError('Invalid patch dimensions')
  const geometry = new PlaneGeometry(1, 1, 1, segments).translate(0, 0.5, 0)
  const mesh = new InstancedMesh(geometry, material, count)
  const matrix = new Matrix4(),
    color = new Color()
  for (let i = 0; i < count; i++) {
    place(i, matrix.identity(), color.setScalar(1))
    mesh.setMatrixAt(i, matrix)
    mesh.setColorAt(i, color)
  }
  mesh.computeBoundingSphere()
  if (count) mesh.boundingSphere!.radius += padding
  return mesh
}

export interface MeadowOptions {
  width: number
  depth: number
  count: number
  seed?: number
  height?: number
  bladeWidth?: number
  ground?: (x: number, z: number) => number
  padding?: number
}

/** A repeatable, terrain-following rectangular patch centred on the local origin. */
export function meadow(material: ShaderMaterial, options: MeadowOptions) {
  const { count, seed = 1, width, depth, height = 0.65, bladeWidth = 0.055, ground, padding } = options
  if (![width, depth, height, bladeWidth].every((v) => Number.isFinite(v) && v > 0))
    throw new RangeError('Meadow dimensions must be finite and positive')
  const random = seeded(seed)
  const scale = new Vector3()
  return foliagePatch(
    count,
    material,
    (_, matrix, color) => {
      const x = (random() - 0.5) * width,
        z = (random() - 0.5) * depth
      const variation = 0.83 + 0.15 * Math.sin(0.85 * x + z) + random() * 0.35
      matrix.makeRotationY(random() * Math.PI)
      matrix.scale(scale.set(bladeWidth * (0.6 + random() * 0.8), height * variation, 1))
      matrix.setPosition(x, ground?.(x, z) ?? 0, z)
      color.setScalar(0.58 + 0.46 * random())
    },
    3,
    padding,
  )
}
