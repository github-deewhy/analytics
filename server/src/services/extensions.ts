import { existsSync } from 'node:fs'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Ctx, Filters, Params, Range, Step } from './queries.js'

/**
 * Extension points: small registries that optional modules in `src/ee/` can add to when that folder exists.
 */

export interface ReportArgs {
  site: { id: number; domain: string; timezone: string }
  ctx: Ctx
  range: Range
  filters: Filters
  query: Record<string, string | undefined>
}
export type ReportHandler = (args: ReportArgs) => Promise<unknown>

export type Features = ReadonlySet<string>
/** Every registry entry names the feature it belongs to, so it can be switched on per site owner. */
export interface Tagged<T> {
  feature: string
  run: T
}

/** Extra `/api/stats/:domain/:report` reports contributed by optional modules. */
export const reportHandlers = new Map<string, Tagged<ReportHandler>>()
/** Feature names present in this build (the maximum any account can have). */
export const features = new Set<string>()

/**
 * Which of the build's features a site owner may use. Default: all of them (default).
 * A per-owner policy replaces this with a per-owner decision. Must never grant a feature the build lacks.
 */
type FeatureResolver = (ownerId: number) => Promise<Features>
let resolver: FeatureResolver | null = null
export function setFeatureResolver(fn: FeatureResolver | null) {
  resolver = fn
}
export async function featuresForOwner(ownerId: number): Promise<Features> {
  if (!resolver) return features
  const granted = await resolver(ownerId)
  return new Set([...granted].filter((f) => features.has(f)))
}
/** Entries of a registry that are enabled in `feats` (default: everything in the build). */
export function active<T extends { feature: string }>(list: readonly T[], feats: Features = features): T[] {
  return list.filter((x) => feats.has(x.feature))
}

/**
 * Pages are not allowed to be framed by other sites (`frame-ancestors 'self'`). A relaxer may return a
 * `frame-ancestors` source list (for example `*`) for a request it recognises; the first non-null answer wins.
 */
export const frameRelaxers: ((req: FastifyRequest) => Promise<string | null>)[] = []

/**
 * Checks run before a site is created (e.g. a site limit). Return an error message to refuse.
 */
/**
 * Checks run before any stats report of a site is served (e.g. a locked dashboard). Return an error message to
 * answer 402. Data collection is never guarded.
 */
export const readGuards: ((ownerId: number) => Promise<string | null>)[] = []
export const siteCreateGuards: ((ownerId: number) => Promise<string | null>)[] = []

/** Context passed to enrichers: the same site, range and filters as the report being enriched. */
export interface EnrichCtx {
  ctx: Ctx
  range: Range
  filters: Filters
}
type Row = Record<string, any>
/** Optional modules add fields to public reports without the public code knowing about them. */
export const aggregateEnrichers: Tagged<(a: EnrichCtx) => Promise<Row>>[] = []
export const breakdownEnrichers: Tagged<(a: EnrichCtx & { property: string; event?: string; rows: Row[] }) => Promise<void>>[] = []
export const goalEnrichers: Tagged<(a: EnrichCtx & { goals: { id: number; type: 'event' | 'page'; value: string; props: Record<string, string> | null }[]; rows: Row[] }) => Promise<void>>[] = []

/**
 * A optional keyed property (e.g. `prop:<key>`): lets filters and breakdowns address a name stored in the event's
 * free-form properties. `isValid` checks a full name, `filterExpr` returns the SQL text expression for filters.
 */
export interface PropertyProvider {
  feature: string
  prefix: string
  isValid(name: string): boolean
  filterExpr(name: string, p: Params): string
  breakdown(a: EnrichCtx & { property: string; event?: string; limit: number; pct: (n: number) => number }): Promise<Row[]>
}
export const propertyProviders: PropertyProvider[] = []
/** Extra SQL conditions on goal steps (e.g. property matching). Return null when not applicable. */
export const stepConditions: Tagged<(step: Step, p: Params, alias: string) => string | null>[] = []


/** Loads the optional `ee` folder. A missing folder is normal (this build); a broken one is fatal. */
export async function loadExtensions(app: FastifyInstance): Promise<void> {
  // Compiled builds ship ee/index.js; tsx and vitest run ee/index.ts. No folder means this build.
  const dir = new URL('../ee/', import.meta.url)
  if (!existsSync(new URL('index.js', dir)) && !existsSync(new URL('index.ts', dir))) return
  const mod = (await import(/* @vite-ignore */ new URL('index.js', dir).href)) as { register(app: FastifyInstance): Promise<void> }
  await mod.register(app)
}
