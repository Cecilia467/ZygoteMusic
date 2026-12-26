// The RN app under src/ is type-checked by the root tsconfig (React Native
// types). The web/UWP port only needs to type-check its own browser-targeted
// shims; app modules imported through the `@/` alias are treated as opaque so
// RN-specific types (e.g. className on View) do not leak into this project.
declare module '@/*'
declare module '*.css'
