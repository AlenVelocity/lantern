import {
  Frustum,
  Plane,
  Matrix4,
  PerspectiveCamera,
  Vector3,
  Vector4,
  HalfFloatType,
  LinearMipmapLinearFilter,
  WebGLRenderTarget,
  type Box3,
  type Scene,
  type WebGLRenderer,
  type Texture,
  type Object3D,
} from 'three'

/** A horizontal mirror shared by water and wet ground. The oblique projection
 * culls objects below the plane even when the viewer leans close to its surface. */
export class Planar {
  private readonly camera = new PerspectiveCamera()
  private readonly normal = new Vector3(0, 1, 0)
  private readonly targetPoint = new Vector3()
  private readonly plane = new Plane()
  private readonly clip = new Vector4()
  private readonly corner = new Vector4()
  private readonly buffer
  private readonly last = new Matrix4()
  private readonly lastProjection = new Matrix4()
  private readonly frustum = new Frustum()
  private readonly eyeVP = new Matrix4()
  private skip = 0
  readonly uniforms = {
    reflected: { value: null as Texture | null },
    reflectionVP: { value: new Matrix4() },
    reflectionOn: { value: 0 },
  }
  enabled = true
  /** Optional world-space bounds of surfaces that sample this reflection. */
  readonly receivers: Box3[] = []
  exclude = new Set<Object3D>()
  constructor(
    renderer: WebGLRenderer,
    readonly height = 0,
  ) {
    const type =
      renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float')
        ? HalfFloatType
        : undefined
    // At grazing angles a single ripple can span many reflected pixels.
    // Trilinear filtering keeps narrow window bars and bright sky from aliasing.
    this.buffer = new WebGLRenderTarget(1, 1, {
      type,
      generateMipmaps: true,
      minFilter: LinearMipmapLinearFilter,
    })
  }
  draw(renderer: WebGLRenderer, scene: Scene, eye: PerspectiveCamera, width: number, height: number) {
    const u = this.uniforms
    eye.updateWorldMatrix(true, false)
    const cam = this.camera
    cam.position.setFromMatrixPosition(eye.matrixWorld)
    if (!this.enabled || cam.position.y <= this.height) {
      u.reflectionOn.value = 0
      return
    }
    if (this.receivers.length) {
      this.frustum.setFromProjectionMatrix(
        this.eyeVP.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse),
      )
      if (!this.receivers.some((bounds) => this.frustum.intersectsBox(bounds))) {
        u.reflectionOn.value = 0
        return
      }
    }
    const w = Math.max(1, Math.round(width)),
      h = Math.max(1, Math.round(height))
    if (
      u.reflectionOn.value &&
      this.buffer.width === w &&
      this.buffer.height === h &&
      this.last.equals(eye.matrixWorld) &&
      this.lastProjection.equals(eye.projectionMatrix) &&
      ++this.skip < 4
    )
      return
    this.skip = 0
    this.last.copy(eye.matrixWorld)
    this.lastProjection.copy(eye.projectionMatrix)
    cam.position.y = 2 * this.height - cam.position.y
    cam.up.setFromMatrixColumn(eye.matrixWorld, 1).normalize().reflect(this.normal)
    eye.getWorldDirection(this.targetPoint).reflect(this.normal).add(cam.position)
    cam.lookAt(this.targetPoint)
    cam.updateMatrixWorld(true)
    const proj = cam.projectionMatrix.copy(eye.projectionMatrix)
    // Leave room for normal-map distortion beyond the visible frame.
    const p = proj.elements
    p[0] *= 0.92
    p[5] *= 0.92
    cam.projectionMatrixInverse.copy(proj).invert()
    // Keep the wet paving a few millimetres below the clip plane. The shared
    // mirror in the station is slightly below that paving and above the water.
    this.plane.set(this.normal, -this.height - 0.03).applyMatrix4(cam.matrixWorldInverse)
    const { x, y, z } = this.plane.normal
    const c = this.clip.set(x, y, z, this.plane.constant)
    const q = this.corner.set(Math.sign(x), Math.sign(y), 1, 1).applyMatrix4(cam.projectionMatrixInverse)
    const distance = c.dot(q)
    if (distance <= 1e-6) {
      u.reflectionOn.value = 0
      return
    }
    c.multiplyScalar(2 / distance)
    p[2] = c.x
    p[6] = c.y
    p[10] = c.z + 1
    p[14] = c.w
    cam.projectionMatrixInverse.copy(proj).invert()
    u.reflectionVP.value.multiplyMatrices(proj, cam.matrixWorldInverse)
    // Avoid a texture feedback loop on the wet floor material.
    u.reflected.value = null
    u.reflectionOn.value = 0
    const old = renderer.getRenderTarget()
    this.buffer.setSize(w, h)
    const hidden = []
    for (const o of this.exclude)
      if (o.visible) {
        hidden.push(o)
        o.visible = false
      }
    try {
      renderer.setRenderTarget(this.buffer)
      renderer.render(scene, cam)
    } finally {
      renderer.setRenderTarget(old)
      for (const o of hidden) o.visible = true
    }
    u.reflected.value = this.buffer.texture
    u.reflectionOn.value = 1
  }
  dispose() {
    this.buffer.dispose()
    this.exclude.clear()
    this.receivers.length = 0
  }
}

export const planarGLSL = `
  uniform sampler2D reflected;
  uniform mat4 reflectionVP;
  uniform float reflectionOn;
  vec3 reflection(vec3 p,vec2 distortion,vec3 fallback){
    if(reflectionOn<.5)return fallback;
    vec4 ray=reflectionVP*vec4(p,1.);
    if(ray.w<=0.)return fallback;
    vec2 uv=ray.xy/ray.w*.5+.5+distortion*.92;
    vec2 edge=min(uv,1.-uv);
    return mix(fallback,texture2D(reflected,clamp(uv,.001,.999)).rgb,smoothstep(0.,.028,min(edge.x,edge.y)));
  }
`
