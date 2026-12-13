import {
  Data3DTexture,
  DataUtils,
  DepthTexture,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  RGBAFormat,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
  type Scene,
  type Material,
  type Texture,
  type Object3D,
} from 'three'
import type { Grid, Vec3 } from './bake.js'

export interface LightOptions {
  direction?: Vec3
  color?: Vec3
  center?: Vec3
  span?: number
  shadowSize?: number
  probes?: { grid: Grid; data: Float32Array }
}

/** Include in a world-space fragment shader. All inputs and outputs are linear. */
export const lightGLSL = `
  uniform highp sampler3D probes;
  uniform vec3 probeStart, probeScale, probeBias, sun, sunlight;
  uniform float indirect, shadowPixel;
  uniform mat4 sunVP;
  uniform sampler2D shadowDepth;
  vec3 irradiance(vec3 p, vec3 n) {
    vec3 uvw = (p + n*.34 - probeStart) * probeScale + probeBias;
    vec3 L = texture(probes, uvw).rgb;
    return mix(vec3(.045,.055,.08),L,indirect) * (.85+.32*n.y);
  }
  vec3 sunUV(vec3 p){ return (sunVP * vec4(p,1.)).xyz*.5+.5; }
  float shadowAt(vec3 uv){
    return step(uv.z-.00032, textureLod(shadowDepth,uv.xy,0.).r);
  }
  float visibility(vec3 p, vec3 n){
    vec3 uv = sunUV(p + n*.038);
    if(max(abs(uv.x-.5),abs(uv.y-.5))>.498) return 1.;
    vec2 f = fract(uv.xy/shadowPixel-.5);
    uv.xy -= f*shadowPixel;
    vec3 d = vec3(shadowPixel,0.,0.);
    return mix(mix(shadowAt(uv),shadowAt(uv+d.xyy),f.x),
      mix(shadowAt(uv+d.yxy),shadowAt(uv+d.xxy),f.x),f.y);
  }
`

function volume(grid: Grid, data: Float32Array) {
  const [x, y, z] = grid.size
  if (data.length !== x * y * z * 3) throw new RangeError('Expected RGB data for each probe')
  const bytes = new Uint16Array(x * y * z * 4)
  for (let i = 0; i < data.length / 3; i++) {
    for (let j = 0; j < 3; j++) bytes[i * 4 + j] = DataUtils.toHalfFloat(data[i * 3 + j])
    bytes[i * 4 + 3] = 15360
  }
  const tex = new Data3DTexture(bytes, x, y, z)
  tex.type = HalfFloatType
  tex.format = RGBAFormat
  tex.magFilter = tex.minFilter = LinearFilter
  tex.needsUpdate = true
  return tex
}

/** Static shadow map. Re-render on geometry/light changes, never in the steady-state loop. */
export class Lighting {
  readonly uniforms
  private readonly depth
  private readonly camera
  private readonly solid = new MeshBasicMaterial({ side: DoubleSide })
  private readonly cutouts = new Map<Texture, MeshBasicMaterial>()
  dirty = true
  constructor(options: LightOptions = {}) {
    const { center = [0, 0, 0], span = 48, shadowSize = 2048 } = options
    const { grid, data } = options.probes ?? {
      grid: { min: [0, 0, 0], max: [1, 1, 1], size: [1, 1, 1] } as Grid,
      data: new Float32Array([0.38, 0.46, 0.58]),
    }
    const bias = new Vector3(0.5, 0.5, 0.5).divide(new Vector3(...grid.size))
    const scale = new Vector3(...grid.size)
    for (let i = 0; i < 3; i++)
      scale.setComponent(i, (1 - 2 * bias.getComponent(i)) / (grid.max[i] - grid.min[i] || 1))
    const sun = new Vector3(...(options.direction ?? [0.48, 0.33, -1])).normalize()
    this.camera = new OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, span * 3)
    this.camera.position.set(...center).addScaledVector(sun, span * 1.5)
    this.camera.lookAt(new Vector3(...center))
    this.camera.updateMatrixWorld()
    this.depth = new WebGLRenderTarget(shadowSize, shadowSize, {
      depthTexture: new DepthTexture(shadowSize, shadowSize),
    })
    this.uniforms = {
      sun: { value: sun },
      sunlight: { value: new Vector3(...(options.color ?? [2.42, 1.57, 0.875])) },
      probeStart: { value: new Vector3(...grid.min) },
      probeBias: { value: bias },
      probeScale: { value: scale },
      probes: { value: volume(grid, data) },
      indirect: { value: 1 },
      shadowPixel: { value: 1 / shadowSize },
      shadowDepth: { value: this.depth.depthTexture! },
      sunVP: {
        value: new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse),
      },
    }
  }
  refresh(renderer: WebGLRenderer, scene: Scene) {
    if (!this.dirty) return
    const restore = new Map<Mesh, Material | Material[]>()
    const excluded = new Map<Object3D, number>()
    const target = renderer.getRenderTarget()
    try {
      scene.traverse((o) => {
        if (!o.visible || !('material' in o)) return
        // Layers filter this renderable without suppressing its casting children.
        if (!(o instanceof Mesh) || !o.castShadow) {
          excluded.set(o, o.layers.mask)
          o.layers.disableAll()
          return
        }
        restore.set(o, o.material)
        const alpha: Texture | undefined = o.userData.shadowCutout
        if (alpha && !this.cutouts.has(alpha))
          this.cutouts.set(
            alpha,
            new MeshBasicMaterial({
              map: alpha,
              alphaTest: 0.47,
              side: DoubleSide,
            }),
          )
        o.material = alpha ? this.cutouts.get(alpha)! : this.solid
      })
      renderer.setRenderTarget(this.depth)
      renderer.render(scene, this.camera)
      this.dirty = false
    } finally {
      for (const [o, mat] of restore) o.material = mat
      for (const [o, mask] of excluded) o.layers.mask = mask
      renderer.setRenderTarget(target)
    }
  }
  dispose() {
    this.depth.dispose()
    this.solid.dispose()
    this.uniforms.probes.value.dispose()
    this.cutouts.forEach((m) => m.dispose())
  }
}
