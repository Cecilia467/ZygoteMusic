// Type for the Vite `?raw` import of the generated sandbox source. The pattern
// is deliberately specific so it cannot collide with a generic `*?raw`
// declaration elsewhere in the web port.
declare module '*sandbox-source.generated.cjs?raw' {
  const source: string
  export default source
}
