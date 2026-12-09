/** Frontend version from package.json, injected by Vite (see vite.config.ts). */
declare const __APP_VERSION__: string;

/** A stylesheet imported as text (Vite's `?inline`), to be applied on demand. */
declare module "*.css?inline" {
  const css: string;
  export default css;
}
