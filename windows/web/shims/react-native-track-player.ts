// Web/UWP alias target for `react-native-track-player`.
// The engine lives in ./player/engine.mjs so it can be imported directly by
// Node's test runner without a TypeScript loader. See ./player/README.md.
import TrackPlayer, {
  Capability,
  Event,
  PitchAlgorithm,
  RatingType,
  RepeatMode,
  State,
  TrackType,
  createTrackPlayer,
} from './player/engine.mjs'

export { Capability, Event, PitchAlgorithm, RatingType, RepeatMode, State, TrackType, createTrackPlayer }
export default TrackPlayer
