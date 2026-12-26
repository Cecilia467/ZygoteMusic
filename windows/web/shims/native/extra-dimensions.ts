// Web/UWP placeholder for react-native-extra-dimensions-android (only imported
// in commented-out code). Provides the shape callers expect without reading
// Android-specific system properties.
const ExtraDimensions = {
  getRealWindowWidth: () => (typeof window !== 'undefined' ? window.innerWidth : 0),
  getRealWindowHeight: () => (typeof window !== 'undefined' ? window.innerHeight : 0),
  getSoftMenuBarHeight: () => 0,
  getStatusBarHeight: () => 0,
  isSoftMenuBarEnabled: () => false,
}

export default ExtraDimensions
