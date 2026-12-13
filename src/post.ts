import {
  DepthTexture,
  HalfFloatType,
  Matrix4,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
  type PerspectiveCamera,
  type Scene,
} from 'three'
import { TemporalResolve } from './temporal.js'
import { hdrGLSL, createHDRPresenter, type HDRPresenter } from './hdr.js'
import { lightGLSL, type Lighting } from './lighting.js'

const vertexShader = `
varying vec2 coord;
void main(){ coord=uv; gl_Position=vec4(position.xy,0.,1.); }
`
const common = `
  uniform sampler2D hdr;
  uniform vec2 pixel;
  varying vec2 coord;
  float hash(vec2 p){ return fract(52.982 * fract(dot(p,vec2(.06711056,.00583715)))); }
`
const scatter =
  common +
  lightGLSL +
  `
  uniform sampler2D depths;
  uniform mat4 invVP;
  uniform float shafts;
  uniform float optics;
  uniform vec3 sunNDC;
  uniform vec2 sampleShift;
  uniform bool ao;
  uniform float focalPixels;
  vec3 worldAt(vec2 uv) {
    uv+=sampleShift;
    float z=textureLod(depths,uv,0.).r;
    vec4 h=invVP*vec4(uv*2.-1.,z*2.-1.,1.);
    return h.xyz/h.w;
  }
  vec3 tangent(vec2 axis,vec3 p) {
    vec3 a=worldAt(coord+axis)-p, b=p-worldAt(coord-axis);
    return dot(a,a)<dot(b,b)?a:b;
  }
  // Integrate nearby geometry over a spiral in the depth buffer. Prefer the
  // shorter derivative on silhouettes to avoid projecting across depth edges.
  float ambient(vec3 p, float d){
    if(!ao || d>=27.)return 1.;
    vec3 normal=cross(tangent(vec2(pixel.x,0.),p),tangent(vec2(0.,pixel.y),p));
    normal*=inversesqrt(max(1.e-16,dot(normal,normal)));
    float angle=6.283*hash(gl_FragCoord.xy);
    vec2 dir=vec2(cos(angle),sin(angle));
    float radius=clamp(.42*focalPixels/max(.2,d),5.,74.);
    float occ=0.;
    for(int i=0;i<12;i++){
      float t=(float(i)+1.)/12.;
      vec3 diff=worldAt(coord+dir*pixel*(1.+radius*t*t))-p;
      float l=max(.001,length(diff));
      occ+=max(0.,dot(normal,diff)/l-.145)*(1.-smoothstep(.12,.62,l));
      dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
    }
    return 1.-min(.54,occ*.18)*(1.-smoothstep(15.,27.,d));
  }
  vec3 bright(vec2 uv){return clamp(texture2D(hdr,uv).rgb-1.,0.,3.);}
  void main(){
    vec2 d=pixel*1.14;
    vec3 glow = .25*(bright(coord+d)+bright(coord-d)+bright(coord+vec2(d.x,-d.y))+bright(coord+vec2(-d.x,d.y)));
    vec3 endPos=worldAt(coord);
    vec3 ray=endPos-cameraPosition;
    float shade=ambient(endPos,length(ray));
    if(shafts>0.){
      float dist=min(length(ray),32.);
      vec3 dir=normalize(ray);
      float phase=.08+1.45*pow(max(0.,dot(dir,sun)),8.);
      vec3 stepUV=(sunUV(cameraPosition+dir*dist)-sunUV(cameraPosition))/16.;
      vec3 pos=sunUV(cameraPosition)+stepUV*hash(gl_FragCoord.xy);
      float s=0.;
      for(int i=0;i<16;++i){
        s += shadowAt(pos) * (1.-smoothstep(.44,.5,max(abs(pos.x-.5),abs(pos.y-.5))));
        pos+=stepUV;
      }
      glow += sunlight*phase*dist*(.000205*s)*shafts;
    }
    if(optics>0.){
      vec2 spot=.5*sunNDC.xy+.5-sampleShift;
      vec2 d=coord-spot;d.x*=pixel.y/pixel.x;
      float r=length(d);
      if(sunNDC.z>0. && min(spot.x,spot.y)>0. && max(spot.x,spot.y)<1. && r<.54){
        float trans=0.;
        for(int j=0;j<9;j++){
          vec2 offset=vec2(float(j%3)-1.,float(j/3)-1.)*.0024;
          trans+=step(.999985,textureLod(depths,spot+sampleShift+offset,0.).r)/9.;
        }
        float axis=pow(abs(cos(4.*atan(d.y,d.x)+.43)),72.);
        float disc=.44*exp(-r*24.)+2.2*exp(-r*95.);
        float beam=axis*10.*exp(-r*32.);
        vec2 edge=min(spot,1.-spot);
        glow+=vec3(1.,.632,.276)*trans*(disc+beam)*optics*smoothstep(0.,.045,min(edge.x,edge.y));
      }
    }
    gl_FragColor=vec4(glow,shade);
  }
`
const closeFocus = `
 uniform sampler2D depths;
 uniform vec2 focusPlanes, sampleShift;
 uniform float focusRadius;
 // Temporal color is unjittered. Depth still belongs to the camera sample.
 float depthAt(vec2 p){return textureLod(depths,p+sampleShift,0.).r;}
 float radiusAt(float z){return focusRadius*smoothstep(focusPlanes.x,focusPlanes.y,z);}
 // Bilinear reconstruction of a half-resolution pixel already contributes
 // roughly 1.5 square pixels of radial variance, like a disk of radius sqrt(3).
 const float reconstruction = 3.;
`
const defocus =
  common +
  closeFocus +
  `
 float coverage(float z){return smoothstep(focusPlanes.x-.002,focusPlanes.x+.01,z);}
 void main(){
   float z=depthAt(coord);
   float radius=radiusAt(z);
   if(radius<=0.){gl_FragColor=vec4(0.);return;}
   float disk=radius*radius-reconstruction;
   if(disk<=0.){
     gl_FragColor=vec4(textureLod(hdr,coord,0.).rgb,1.)*coverage(z);
     return;
   }
   vec2 extent=pixel*sqrt(disk);
   vec2 dir=vec2(1.,0.);
   vec4 sum=vec4(0.);
   for(int i=0;i<12;++i){
     dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
     vec2 at=coord+dir*extent*sqrt(float(i+1)/12.);
     sum+=vec4(textureLod(hdr,at,0.).rgb,1.)*coverage(depthAt(at));
   }
   // Keep coverage premultiplied through the bilinear upsample. A rejected
   // foreground texel contributes neither color nor weight to its neighbors.
   gl_FragColor=sum/12.;
 }
`
// A short edge-directed resolve, lens scatter, filmic curve and sRGB transfer in one pass.
const composite =
  common +
  closeFocus +
  hdrGLSL +
  `
 uniform sampler2D haze;
 uniform sampler2D blurred;
 uniform float exposure;
 uniform bool extended;
 uniform float optics;
 uniform bool aa;
 vec3 readPixel(vec2 p){return texture2D(hdr,p).rgb;}
 float luma(vec3 c){return dot(c,vec3(.299,.587,.114));}
 void main(){
   vec3 c=readPixel(coord);
   if(aa){
     vec2 h=pixel*.54;
     float a=luma(readPixel(coord+vec2(-h.x,h.y))), b=luma(readPixel(coord+h));
     float e=luma(readPixel(coord-h)), f=luma(readPixel(coord+vec2(h.x,-h.y)));
     vec2 v=vec2(e+f-a-b,a+e-b-f);
     float g=max(abs(v.x),abs(v.y));
     if(g>.04){
       v=clamp(v/(min(abs(v.x),abs(v.y))+.045),-4.,4.)*pixel*.245;
       c=.38*c+.31*(readPixel(coord+v)+readPixel(coord-v));
     }
   }
   if(optics>0.){
     vec2 ofs=pixel*1.28;
     vec3 surround=.25*(readPixel(coord+ofs)+readPixel(coord-ofs)+readPixel(coord+vec2(ofs.x,-ofs.y))+readPixel(coord+vec2(-ofs.x,ofs.y)));
     c+=optics*min(.58*max(c,0.),max(-.49*c,.37*(c-surround)));
   }
   // Test the full-resolution depth at the displayed pixel so thin fingers
   // stay sharp. Retain the original center tap when the disk has no coverage.
   if(focusRadius>0.){
     float radius=radiusAt(depthAt(coord));
     if(radius>0.){
       vec4 disk=textureLod(blurred,coord,0.)*12.;
       c=mix(c,(c+disk.rgb)/(1.+disk.a),min(1.,radius*radius/reconstruction));
     }
   }
   vec2 d=pixel*3.1;
   vec4 glow=texture2D(haze,coord)*.36;
   glow+=.16*(texture2D(haze,coord+d)+texture2D(haze,coord-d)+
      texture2D(haze,coord+vec2(d.x,-d.y))+texture2D(haze,coord+vec2(-d.x,d.y)));
   c=c*glow.a+glow.rgb;
   vec2 q=coord-.5;
   c*=exposure*(1.-(.68+.51*optics)*dot(q,q));
   c=mix(c,max(c-vec3(.003,.002,.001),vec3(0.))*vec3(1.012,.987,.958),optics);
   c=max(c,vec3(0.));
   if(extended){gl_FragColor=vec4(encodeHDR(c),1.);return;}
   c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
   c=pow(c,vec3(.454545));
   c+=(hash(gl_FragCoord.xy)-.5)*.012;
   gl_FragColor=vec4(c,1.);
 }
`
export class Pipeline {
  private presenter: HDRPresenter | null = null
  temporal = false
  private readonly resolve = new TemporalResolve()
  private readonly extended = { value: false }
  private readonly hdr
  private hdrSerial = 0
  private initializing?: Promise<HDRPresenter | null>
  get hdrActive() {
    return !!this.presenter?.active
  }
  get linearHDR() {
    return this.hdr.texture.type === HalfFloatType
  }
  async setHDR(
    source: HTMLCanvasElement,
    display: HTMLCanvasElement,
    active: boolean,
    onLost?: () => void,
  ) {
    const serial = ++this.hdrSerial
    this.presenter?.dispose()
    this.presenter = null
    if (!active || !this.linearHDR) return false
    if (this.initializing) await this.initializing
    if (serial !== this.hdrSerial) return false
    this.initializing = createHDRPresenter(source, display, onLost).catch(() => null)
    const presenter = await this.initializing
    this.initializing = undefined
    if (serial !== this.hdrSerial) {
      presenter?.dispose()
      return false
    }
    this.presenter = presenter
    return this.hdrActive
  }
  private readonly haze
  private readonly focusTarget
  private readonly focusPass
  private readonly scatterPass
  private readonly outputPass
  private readonly quad
  private readonly camera = new OrthographicCamera()
  private readonly invVP = new Matrix4()
  private readonly pixel = new Vector2()
  readonly exposure = { value: 0.92 }
  readonly shafts = { value: 1 }
  readonly optics = { value: 0 }
  /** Optional first-person close focus, from zero (off) to one. */
  readonly closeUp = { value: 0 }
  private focusStart = 0.53
  private focusEnd = 1.56

  /** Positive distances along the view axis where background blur starts and reaches full strength. */
  setFocusRange(start: number, end: number) {
    if (!(start > 0 && end > start && Number.isFinite(end)))
      throw new RangeError('Expected finite focus distances with 0 < start < end')
    this.focusStart = start
    this.focusEnd = end
  }

  /** Invalidate temporal samples before rendering a discontinuous camera or scene change. */
  resetHistory() {
    this.resolve.reset()
  }

  private readonly focusPlanes = new Vector2()
  private readonly focusRadius = { value: 0 }
  private readonly sunNDC = { value: new Vector3() }
  private readonly sun: Vector3
  readonly aa = { value: true }
  readonly occlusion = { value: true }
  private readonly focalPixels = { value: 1 }
  constructor(renderer: WebGLRenderer, lighting: Lighting) {
    this.sun = lighting.uniforms.sun.value
    const type =
      renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float')
        ? HalfFloatType
        : undefined
    this.hdr = new WebGLRenderTarget(1, 1, { type, depthTexture: new DepthTexture(1, 1) })
    this.haze = new WebGLRenderTarget(1, 1, { type, depthBuffer: false })
    this.focusTarget = new WebGLRenderTarget(1, 1, { type, depthBuffer: false })
    const uniforms = {
      optics: this.optics,
      sunNDC: this.sunNDC,
      hdr: { value: this.hdr.texture },
      pixel: { value: this.pixel },
    }
    this.scatterPass = new ShaderMaterial({
      vertexShader,
      fragmentShader: scatter,
      uniforms: {
        ...uniforms,
        ...lighting.uniforms,
        depths: { value: this.hdr.depthTexture },
        invVP: { value: this.invVP },
        shafts: this.shafts,
        ao: this.occlusion,
        focalPixels: this.focalPixels,
        sampleShift: { value: this.resolve.sampleShift },
      },
    })
    const focus = {
      depths: { value: this.hdr.depthTexture },
      sampleShift: { value: this.resolve.sampleShift },
      focusPlanes: { value: this.focusPlanes },
      focusRadius: this.focusRadius,
    }
    this.focusPass = new ShaderMaterial({
      vertexShader,
      fragmentShader: defocus,
      uniforms: { ...uniforms, ...focus },
    })
    this.outputPass = new ShaderMaterial({
      vertexShader,
      fragmentShader: composite,
      uniforms: {
        ...uniforms,
        ...focus,
        haze: { value: this.haze.texture },
        blurred: { value: null },
        exposure: this.exposure,
        extended: this.extended,
        aa: this.aa,
      },
    })
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.scatterPass)
    this.quad.frustumCulled = false
  }
  resize(w: number, h: number) {
    this.hdr.setSize(w, h)
    this.haze.setSize(Math.ceil(w / 4), Math.ceil(h / 4))
    this.focusTarget.setSize(Math.ceil(w / 2), Math.ceil(h / 2))
    this.pixel.set(1 / w, 1 / h)
  }
  /** Queue compilation against the same linear render target used for draws.
   * The caller may build more geometry while the browser compiles shaders. */
  prepare(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, warmCloseUp = false) {
    const previous = renderer.getRenderTarget()
    const material = this.quad.material
    try {
      renderer.setRenderTarget(this.hdr)
      const main = renderer.compileAsync(scene, camera)
      this.quad.material = this.scatterPass
      const haze = renderer.compileAsync(this.quad, this.camera)
      // Binding the target allocates its framebuffer. Other maps can defer
      // both this allocation and shader compilation until close focus is used.
      let focus
      if (warmCloseUp) {
        renderer.setRenderTarget(this.focusTarget)
        this.quad.material = this.focusPass
        focus = renderer.compileAsync(this.quad, this.camera)
      }
      renderer.setRenderTarget(null)
      this.quad.material = this.outputPass
      const ready = Promise.all([main, haze, renderer.compileAsync(this.quad, this.camera)])
      return focus ? Promise.all([ready, focus]).then(([result]) => result) : ready
    } finally {
      this.quad.material = material
      renderer.setRenderTarget(previous)
    }
  }
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    const temporal = this.temporal && this.linearHDR
    renderer.setRenderTarget(this.hdr)
    if (temporal) this.resolve.jitter(camera, this.hdr.width, this.hdr.height)
    try {
      renderer.render(scene, camera)
    } catch (error) {
      if (temporal) this.resolve.restore(camera)
      renderer.setRenderTarget(null)
      throw error
    }
    const pos = this.sunNDC.value.copy(this.sun).transformDirection(camera.matrixWorldInverse)
    const facing = -pos.z
    if (facing > 1e-5) pos.applyMatrix4(camera.projectionMatrix)
    else pos.set(2, 2, 0)
    pos.z = facing
    this.focalPixels.value = camera.projectionMatrix.elements[5] * this.hdr.height * 0.5
    this.invVP.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse)
    let source = this.hdr.texture
    if (temporal) {
      try {
        source = this.resolve.resolve(renderer, camera, this.hdr, this.invVP)
      } finally {
        this.resolve.restore(camera)
      }
    } else this.resolve.reset()
    this.scatterPass.uniforms.hdr.value = source
    this.outputPass.uniforms.hdr.value = source
    // Express the optical radius in internal render pixels. The final
    // composite can run at a higher resolution when adaptive scaling is on.
    const radius = this.closeUp.value * this.hdr.height * 0.005
    this.focusRadius.value = radius > 0.1 ? radius : 0
    this.outputPass.uniforms.blurred.value = this.focusRadius.value ? this.focusTarget.texture : null
    if (this.focusRadius.value) {
      // Project camera-space distances to the perspective depth texture.
      const { near, far } = camera
      const scale = far / (far - near)
      this.focusPlanes.set(scale * (1 - near / this.focusStart), scale * (1 - near / this.focusEnd))
      this.focusPass.uniforms.hdr.value = source
      this.quad.material = this.focusPass
      renderer.setRenderTarget(this.focusTarget)
      renderer.render(this.quad, this.camera)
    }
    this.camera.position.copy(camera.position)
    this.quad.material = this.scatterPass
    renderer.setRenderTarget(this.haze)
    renderer.render(this.quad, this.camera)
    this.quad.material = this.outputPass
    renderer.setRenderTarget(null)
    this.extended.value = this.hdrActive
    renderer.render(this.quad, this.camera)
    if (this.extended.value && !this.presenter?.present()) {
      this.extended.value = false
      renderer.render(this.quad, this.camera)
    }
  }
  dispose() {
    this.hdrSerial++
    this.presenter?.dispose()
    this.resolve.dispose()
    this.hdr.dispose()
    this.haze.dispose()
    this.focusTarget.dispose()
    this.focusPass.dispose()
    this.quad.geometry.dispose()
    this.scatterPass.dispose()
    this.outputPass.dispose()
  }
}
