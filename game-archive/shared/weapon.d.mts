export type Point = [number, number]
export type Pose = {
  x: number
  y: number
  rot: number
  scale: number
  flipX: boolean
  flipY: boolean
  visible: boolean
  zOrder: "front" | "behind"
}
export type Track = {
  interp: "linear" | "smooth" | "step"
  keyframes: Record<number, Pose>
  masks: Record<number, Point[]>
  bakedFrames: Pose[]
}
export type Weapon = { pivot: Point; action: string; tracks: Record<string, Track> }
export function sample(track: Track, frame: number): Pose
export function bake(track: Omit<Track, "bakedFrames">): Track
export function validateWeapon(value: unknown): { error: string; path: string } | null
