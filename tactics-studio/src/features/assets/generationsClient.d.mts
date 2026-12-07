import type { AssetApiError } from "./api.d.mts"

export declare const GENERATION_KINDS: readonly string[]
export declare const GENERATION_MAX_PROMPT: number
export declare const GENERATION_MAX_COUNT: number

export interface GenerationTaskAsset {
  id: string
  name: string
  sha256: string
}

export interface GenerationTask {
  id: string
  kind: string
  prompt: string
  count: number
  seed: string
  status: "queued" | "running" | "completed" | "failed" | string
  attempts: number
  generator: { id: string }
  created_ms: number
  updated_ms: number
  error?: string
  assets?: GenerationTaskAsset[]
}

export interface GenerationSubmitRequest {
  kind: string
  prompt: string
  count?: number
}

export interface GenerationsClient {
  submitGeneration(projectId: string, request: GenerationSubmitRequest): Promise<GenerationTask>
  listGenerations(projectId: string): Promise<GenerationTask[]>
  getGeneration(projectId: string, taskId: string): Promise<GenerationTask | null>
  retryGeneration(projectId: string, taskId: string): Promise<GenerationTask>
}

export interface GenerationsClientOptions {
  fetchImpl?: typeof fetch
}

export declare function validateGenerationRequest(
  request: GenerationSubmitRequest,
): { error: string; path: string } | null

export declare function createGenerationsClient(options?: GenerationsClientOptions): GenerationsClient

export declare function isTerminalStatus(status: string | undefined): boolean

export declare function describeGenerationStatus(status: string | undefined): string

export type { AssetApiError }
