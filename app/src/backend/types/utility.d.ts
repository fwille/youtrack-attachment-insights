/**
 * Extracts RPC signature from HTTP handler function.
 * Converts handler context types to client-callable functions with Promise return types.
 * 
 * @template T - Handler function type
 * @returns Function signature for the generated API client
 * 
 * @example
 * // Backend handler
 * export default function handle(ctx: CtxPost<CreateBody, Response>) { ... }
 * export type Handle = typeof handle;
 * 
 * // Generated API client method
 * api.global.create: (body: CreateBody, query?: Partial<{}>) => Promise<Response>
 */
// The original generated version of this type fixed the handler-scope
// parameter to the bare `string` type (e.g. `CtxPost<Body, Res, Query,
// string>`), rather than inferring it. Real handlers always instantiate
// that parameter with a literal scope ("global" | "project" | "issue" |
// "article" | "user"), and under `strictFunctionTypes` a function
// accepting the narrower `Extract<Ctx, {scope: "global"}> & {...}` isn't
// assignable to a function type expecting the wider
// `Extract<Ctx, {scope: string}> & {...}` (contravariant parameter
// checking) — so this conditional type silently fell through to `never`
// for every real handler in the codebase. Nothing ever caught it because
// nothing in this project's build/lint/test pipeline ran a real `tsc`
// type-check before now (Vite/Vitest both transpile via esbuild, which
// strips types without checking them). Fixed by inferring the scope
// parameter (`infer S extends string`) instead of fixing it to `string`,
// so the pattern matches whatever literal scope the real handler uses.
// Sequential nested conditionals rather than unions of candidate patterns
// sharing one set of `infer` names — TS's inference for a shared `infer`
// variable across union branches doesn't reliably collapse to the single
// matched branch's type (observed: it produced `never` for the query
// parameter even once the handler correctly matched the `CtxGet` branch).
type CtxOf<T> = T extends (ctx: infer C) => void ? C : never;
type QueryOf<C> = C extends {request: {query: infer Q}} ? Q : never;
type ResOf<C> = C extends {response: {json: (object: infer R) => void}} ? R : never;
type BodyOf<C> = C extends {request: {json: () => infer B}} ? B : never;
// CtxGet/CtxDelete type their body as `never` (HttpRequest<never, Q>);
// CtxPost/CtxPut type it as the handler's real request body. The [x]
// extends [never] wrapping (rather than a bare `BodyOf<C> extends never`)
// keeps this a single check rather than a distributive conditional over
// BodyOf<C>'s members, which matters because `never` is the one type that
// distributive conditionals treat specially (they'd just vanish instead of
// producing `false`).
type HasBody<C> = [BodyOf<C>] extends [never] ? false : true;

export type ExtractRPCFromHandler<T> =
  HasBody<CtxOf<T>> extends true
    ? (body: BodyOf<CtxOf<T>>, query?: Partial<QueryOf<CtxOf<T>>>) => Promise<ResOf<CtxOf<T>>>
    : (query?: Partial<QueryOf<CtxOf<T>>>) => Promise<ResOf<CtxOf<T>>>;
