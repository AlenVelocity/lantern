import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Matrix3,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type ColorRepresentation,
  type Material,
  type Euler,
} from 'three'

const up = new Vector3(0, 1, 0)
type V3 = [number, number, number]

export function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

/** Combine static parts into one indexed mesh with world-space attributes. */
export class Batch {
  private p: number[] = []
  private n: number[] = []
  private uv: number[] = []
  private baked: number[] = []
  private c: number[] = []
  private index: number[] = []
  private point = new Vector3()
  private normalMatrix = new Matrix3()
  private m = new Matrix4()
  private q = new Quaternion()
  private tint = new Color()
  private offset = new Vector3()
  private scale = new Vector3()

  add(
    g: BufferGeometry,
    color: ColorRepresentation,
    at: V3,
    size: V3 = [1, 1, 1],
    rotation?: Euler | Quaternion,
  ) {
    const { position, normal, uv, aBake } = g.attributes
    const start = this.p.length / 3
    this.tint.set(color)
    const q =
      rotation instanceof Quaternion
        ? rotation
        : rotation
          ? this.q.setFromEuler(rotation)
          : this.q.identity()
    this.m.compose(this.offset.set(...at), q, this.scale.set(...size))
    this.normalMatrix.getNormalMatrix(this.m)
    for (let i = 0; i < position.count; i++) {
      const v = this.point.fromBufferAttribute(position, i).applyMatrix4(this.m)
      this.p.push(v.x, v.y, v.z)
      v.fromBufferAttribute(normal, i).applyNormalMatrix(this.normalMatrix)
      this.n.push(v.x, v.y, v.z)
      this.c.push(this.tint.r, this.tint.g, this.tint.b)
      this.baked.push(aBake ? aBake.getX(i) : 0, aBake ? aBake.getY(i) : 0)
      this.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0)
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.index.push(start + g.index.getX(i))
    else for (let i = 0; i < position.count; i++) this.index.push(start + i)
    return this
  }

  /** Orient a Y-axis primitive between two points. The input must be one unit tall. */
  segment(geometry: BufferGeometry, color: ColorRepresentation, from: V3, to: V3, radius: number) {
    const [x, y, z] = from,
      [u, v, w] = to
    const d = this.point.set(u - x, v - y, w - z),
      h = d.length()
    this.q.setFromUnitVectors(up, d.normalize())
    return this.add(
      geometry,
      color,
      [(x + u) * 0.5, (y + v) * 0.5, (z + w) * 0.5],
      [radius, h, radius],
      this.q,
    )
  }
  mesh(material: Material, cast = true) {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.n, 3))
    g.setAttribute('color', new Float32BufferAttribute(this.c, 3))
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    g.setAttribute('aBake', new Float32BufferAttribute(this.baked, 2))
    g.setIndex(this.index)
    const mesh = new Mesh(g, material)
    mesh.castShadow = cast
    return mesh
  }
}
