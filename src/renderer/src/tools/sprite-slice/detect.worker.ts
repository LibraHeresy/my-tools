import {
  detectSpriteRegions,
  type SpriteDetectOptions,
  type SpriteRegion
} from './detect'

export interface DetectWorkerRequest {
  data: Uint8ClampedArray
  width: number
  height: number
  options: SpriteDetectOptions
}

export interface DetectWorkerResponse {
  regions: SpriteRegion[]
  error?: string
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<DetectWorkerRequest>) => void) | null
  postMessage: (message: DetectWorkerResponse) => void
}

workerScope.onmessage = (event: MessageEvent<DetectWorkerRequest>) => {
  const { data, width, height, options } = event.data
  try {
    const regions = detectSpriteRegions({ data, width, height }, options)
    workerScope.postMessage({ regions })
  } catch (error) {
    workerScope.postMessage({
      regions: [],
      error: error instanceof Error ? error.message : String(error)
    })
  }
}
