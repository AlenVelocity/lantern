import {
  BackSide,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  FogExp2,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Scene,
} from 'three'
import { pine } from './ridge-textures.js'
import { Batch, seeded } from '../src/index.js'

// Static scenery shared by both views of the wind study.
export function ground(x: number, z: number) {
  return Math.sin(x * 0.31 + z * 0.4) * 0.55 + Math.cos(z * 0.71) * 0.23
}

const grain = `
  float hash(vec2 p){ return fract(sin(dot(p,vec2(41.31,287.61)))*12579.41); }
  float noise2d(vec2 p){
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
  }
  float grain(vec2 p){
    float f=0.;
    for(int i=0;i<5;i++){
      f+=noise2d(p)*exp2(-float(i)-1.);
      p=p*2.14+12.9;
    }
    return f;
  }
`

export function ridge(scene: Scene) {
  scene.fog = new FogExp2('#ec9263', 0.025)
  const sky = new ShaderMaterial({
    side: BackSide,
    vertexShader: `
      varying vec3 ray;
      void main(){
        ray = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position,1.);
      }`,
    fragmentShader:
      grain +
      `
      varying vec3 ray;
      void main(){
        vec3 d = normalize(ray);
        float r = distance(d,normalize(vec3(.32,.14,-1.)));
        vec3 sky = mix(vec3(1.62,.45,.13),vec3(.052,.079,.168),smoothstep(.01,.34,d.y));
        float cloud = smoothstep(.46,.8,grain(d.xy*vec2(3.,18.)));
        sky=mix(sky, vec3(.54,.22,.16),cloud*.78);
        sky += vec3(1.1,.52,.16)*exp(-6.*r) + vec3(6.,4.,1.6)*(1.-smoothstep(.048,.051,r));
        for(int i=0;i<3;i++){
          float t = float(i);
          float h = .053-.039*t+.24*abs(d.x-.26)+.14*(grain(vec2(d.x*7.,t+13.))-.4);
          vec3 haze=mix(vec3(.18,.066,.068),vec3(.85,.36,.17),smoothstep(.02,.22,h-d.y+.11-.05*t));
          sky=mix(sky,haze,1.-smoothstep(h,h+.002,d.y));
        }
        gl_FragColor = vec4(sky,1.);
      }`,
  })
  const dome = new Mesh(new SphereGeometry(180, 48, 24), sky)
  dome.frustumCulled = false
  scene.add(dome)

  const batch = new Batch()
  const surface = new PlaneGeometry(56, 42, 150, 120).rotateX(-Math.PI / 2).translate(0, 0, -10)
  const p = surface.attributes.position
  for (let i = 0; i < p.count; i++) p.setY(i, ground(p.getX(i), p.getZ(i)) - 0.025)
  surface.computeVertexNormals()
  batch.add(surface, 0x473426, [0, 0, 0])

  const rng = seeded(54)
  const cone = new ConeGeometry(1, 1, 12)
  const pole = new CylinderGeometry(0.8, 1, 1, 16)
  const card = new PlaneGeometry(1, 1).translate(0, 0.5, 0)
  for (let layer = 0; layer < 3; layer++) {
    const trees = new Batch()
    for (let i = 0; i < 93; i++) {
      const z = -5 - rng() * 31
      const x = (rng() - 0.5) * 64
      const h = (3 + 8 * rng()) * Math.min(1, 0.13 + Math.abs(x + z * 0.32) / 12)
      trees.add(card, 0x152536, [x, ground(x, z) - 0.12, z], [h * (0.38 + rng() * 0.29), h, 1])
    }
    const map = pine(718 + layer)
    scene.add(trees.mesh(new MeshBasicMaterial({ map, alphaTest: 0.23, vertexColors: true }), false))
  }
  const box = new BoxGeometry()
  // A low fence follows the contour behind the lamp.
  for (let i = -8; i < 9; i++) {
    const x = i * 1.45,
      z = -2.1 - 0.35 * x,
      y = ground(x, z)
    batch.add(
      box,
      0x432731,
      [x, y + 0.54, z],
      [0.127, 1.16, 0.122],
      new Euler(0.07, 0, rng() * 0.15 - 0.075),
    )
    const end = ground(x + 1.45, z - 0.5075)
    for (const offset of [0.54, 0.94])
      batch.segment(pole, 0x4f3234, [x, y + offset, z], [x + 1.45, end + offset, z - 0.5075], 0.04)
  }

  // A signal lamp about three metres from the starting camera gives the
  // close-focus pass a subject beyond the first-person focus distances.
  const x = -1.5,
    z = 2,
    y = ground(x, z)
  const metal = 0x27202a,
    rim = 0xb56b36
  batch.add(box, 0x33212a, [x, y + 1.19, z], [0.16, 2.4, 0.16])
  batch.add(box, metal, [x + 0.31, y + 2.29, z], [0.96, 0.103, 0.14])
  batch.segment(pole, metal, [x, y + 1.75, z], [x + 0.43, y + 2.29, z], 0.048)
  const cx = x + 0.61,
    cy = y + 1.71
  batch.add(new TorusGeometry(0.081, 0.014, 6, 30), rim, [cx, cy + 0.512, z])
  batch.add(cone, metal, [cx, cy + 0.375, z], [0.32, 0.23, 0.32])
  batch.add(pole, metal, [cx, cy + 0.438, z], [0.065, 0.078, 0.065])
  batch.add(pole, metal, [cx, cy - 0.31, z], [0.14, 0.09, 0.14])
  for (const dy of [-0.27, 0.27])
    batch.add(
      new TorusGeometry(0.236, 0.013, 5, 32),
      rim,
      [cx, cy + dy, z],
      [1, 1, 1],
      new Euler(Math.PI / 2, 0, 0),
    )
  const glass = new CylinderGeometry(0.188, 0.188, 0.47, 12)
  batch.add(glass, new Color(4.8, 1.64, 0.24), [cx, cy, z])
  for (const dy of [-0.25, -0.19, 0.19, 0.25])
    batch.add(pole, Math.abs(dy) > 0.2 ? metal : rim, [cx, cy + dy, z], [0.25, 0.044, 0.25])
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    batch.add(pole, metal, [cx + 0.2 * Math.cos(a), cy, z + 0.2 * Math.sin(a)], [0.014, 0.5, 0.014])
  }
  batch.add(new TorusGeometry(0.132, 0.011, 6, 4), metal, [cx, cy, z + 0.204])
  const pin = new SphereGeometry(1, 12, 8)
  for (const dy of [1.83, 2.29, 2.35]) {
    batch.add(box, metal, [x, y + dy, z], [0.18, 0.052, 0.18])
    batch.add(pin, rim, [x, y + dy, z + 0.093], [0.017, 0.017, 0.009])
  }
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12
    for (const dy of [-0.25, 0.25]) {
      batch.add(
        pin,
        rim,
        [cx + 0.234 * Math.sin(a), cy + dy, z + 0.234 * Math.cos(a)],
        [0.009, 0.009, 0.009],
      )
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    batch.segment(
      pole,
      rim,
      [cx, cy + 0.49, z],
      [cx + 0.32 * Math.sin(a), cy + 0.26, z + 0.32 * Math.cos(a)],
      0.006,
    )
  }

  // One material for the static batch. Use the surface normal and position
  // to light each face from the fire and pick out grain along the timber.
  const finish = new ShaderMaterial({
    uniforms: { lamp: { value: new Vector3(cx, cy, z) } },
    vertexColors: true,
    vertexShader: `
      varying vec3 p,n,dye;
      void main(){
        p=position;
        n=normal;
        dye=color;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }`,
    fragmentShader:
      grain +
      `
      uniform vec3 lamp;
      varying vec3 p,n,dye;
      void main(){
        vec3 light=lamp-p;
        vec3 N=normalize(n), V=normalize(cameraPosition-p);
        float sun=max(0.,dot(N,normalize(vec3(.32,.14,-1.))));
        vec2 q=vec2(p.x+p.z,p.y);
        float fleck=grain(q*98.);
        float wood=grain(vec2(102.*q.x+6.*grain(q*8.),q.y*6.));
        vec3 base=dye*(.27+1.9*wood*fleck);
        vec3 c=base*(vec3(.46,.52,.75)+sun*vec3(3.,1.7,.66));
        float shine=pow(max(0.,dot(N,normalize(V+normalize(light)))),18.);
        float fire=max(0.,dot(N,normalize(light)));
        c+=(base*fire+.11*shine)*vec3(1.6,.52,.09)/(.07+dot(light,light));
        c+=vec3(.24,.1,.035)*pow(1.-abs(dot(N,V)),4.)*fleck;
        if(dye.r>1.) c=dye*(.22+fleck)*(.11+1.1*exp(-abs(light.y)*10.));
        if(N.y>.77&&p.y<1.) c=vec3(.083,.048,.018)*(.24+grain(p.xz*12.)+fleck*.33);
        float fog=1.-exp(-.00063*dot(cameraPosition-p,cameraPosition-p));
        gl_FragColor=vec4(mix(c,vec3(.84,.29,.12),fog),1.);
      }`,
  })
  scene.add(batch.mesh(finish, false))
}
