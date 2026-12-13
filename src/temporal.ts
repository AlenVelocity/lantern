import {
  HalfFloatType,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three'

// Halton (2,3), centered on the pixel. Eight phases cover very fine rails.
const offsets = [
  [0, -1 / 6],
  [-0.25, 1 / 6],
  [0.25, -7 / 18],
  [-0.375, -1 / 18],
  [0.125, 5 / 18],
  [-0.125, -5 / 18],
  [0.375, 1 / 18],
  [-0.4375, 7 / 18],
]
const vertexShader = `varying vec2 st;void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`
const fragmentShader = `
uniform sampler2D frame,depths,history;
uniform vec2 pixel, sampleShift;
uniform mat4 oldFromClip;
uniform bool valid;
varying vec2 st;
vec3 tap(vec2 p){return textureLod(frame,st+sampleShift+p*pixel,0.).rgb;}
void main(){
  // Reconstruct a stable display pixel. Both the history and the output
  // represent unjittered pixel centers, only the current render is shifted.
  vec2 center=st+sampleShift;
  vec3 c=tap(vec2(0.));
  float z=textureLod(depths,center,0.).r;
  float eye=1./max(.00001,1.-z);
  vec4 prev=oldFromClip*vec4(center*2.-1.,z*2.-1.,1.);
  vec3 uv=prev.xyz/max(.00001,prev.w)*.5+.5;
  vec4 old=textureLod(history,uv.xy,0.);
  float error=abs((1.-uv.z)*exp2(old.a)-1.);
  float speed=length((st-uv.xy)/pixel);
  if(valid && prev.w>0. && all(lessThan(abs(uv.xy-.5),vec2(.4999))) && (error<.09 || speed<.21)){
    vec3 a=tap(vec2(1.,0.)),b=tap(vec2(-1.,0.)),d=tap(vec2(0.,1.)),e=tap(vec2(0.,-1.));
    vec3 low=min(c,min(min(a,b),min(d,e)));
    vec3 high=max(c,max(max(a,b),max(d,e)));
    vec3 avg=(a+b+d+e+c)*.2;
    // Clamp history against the current neighborhood. This limits ghosting as
    // the water, glass and cutout vegetation move independently of depth.
    float motion=smoothstep(.12,3.,speed);
    vec3 pad=(high-low)*mix(.21,.055,motion)+.003;
    vec3 h=clamp(old.rgb,low-pad,high+pad);
    float response=mix(.91,.56,motion);
    float contrast=length(h-c)/(.1+length(avg));
    response*=1.-mix(.1,.55,motion)*smoothstep(.48,1.9,contrast);
    c=mix(c,h,response);
  }
  gl_FragColor=vec4(c,log2(eye));
}`

/** Temporal history is linear HDR. Alpha encodes log eye depth for rejection. */
export class TemporalResolve {
  private previous = new Matrix4()
  private projection = new Matrix4()
  private prevTarget = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
  private currTarget = this.prevTarget.clone()
  private phase = 0
  readonly sampleShift = new Vector2()
  private uniforms = {
    frame: { value: this.currTarget.texture },
    depths: { value: this.currTarget.texture },
    history: { value: this.prevTarget.texture },
    pixel: { value: new Vector2() },
    sampleShift: { value: this.sampleShift },
    valid: { value: false },
    oldFromClip: { value: new Matrix4() },
  }
  private camera = new OrthographicCamera()
  private mesh = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader }),
  )
  reset() {
    this.uniforms.valid.value = false
    this.sampleShift.set(0, 0)
    this.phase = 0
  }
  jitter(camera: PerspectiveCamera, width: number, height: number) {
    this.projection.copy(camera.projectionMatrix)
    const [x, y] = offsets[this.phase++ % offsets.length]
    this.sampleShift.set(-x / width, -y / height)
    camera.projectionMatrix.elements[8] += (2 * x) / width
    camera.projectionMatrix.elements[9] += (2 * y) / height
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  }
  restore(camera: PerspectiveCamera) {
    camera.projectionMatrix.copy(this.projection)
    camera.projectionMatrixInverse.copy(this.projection).invert()
  }
  resolve(renderer: WebGLRenderer, camera: PerspectiveCamera, target: WebGLRenderTarget, inverse: Matrix4) {
    const { width, height } = target
    if (this.currTarget.width !== width || this.currTarget.height !== height) {
      this.uniforms.valid.value = false
      this.currTarget.setSize(width, height)
      this.prevTarget.setSize(width, height)
      this.uniforms.pixel.value.set(1 / width, 1 / height)
    }
    const u = this.uniforms
    u.frame.value = target.texture
    u.history.value = this.prevTarget.texture
    u.depths.value = target.depthTexture!
    u.oldFromClip.value.multiplyMatrices(this.previous, inverse)
    this.previous.multiplyMatrices(this.projection, camera.matrixWorldInverse)
    renderer.setRenderTarget(this.currTarget)
    renderer.render(this.mesh, this.camera)
    u.valid.value = true
    const swap = this.prevTarget
    this.prevTarget = this.currTarget
    this.currTarget = swap
    return this.prevTarget.texture
  }
  dispose() {
    this.currTarget.dispose()
    this.prevTarget.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
