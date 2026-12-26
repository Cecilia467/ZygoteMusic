// Constants for the web TrackPlayer shim.
//
// The numeric values mirror the constants the Zygote fork of
// react-native-track-player exposes on Android (see the fork's
// android/.../MusicModule.java getConstants()). The app compares against the
// imported enum members, so keeping the native values makes the web shim a
// drop-in replacement and keeps event payloads identical.

export const State = Object.freeze({
  None: 0,
  // Android maps STATE_READY to PlaybackStateCompat.STATE_PAUSED, so the fork's
  // `State.Ready` and `State.Paused` are both 2. The app treats them the same.
  Ready: 2,
  Playing: 3,
  Paused: 2,
  Stopped: 1,
  Buffering: 6,
  Connecting: 8,
})

export const Event = Object.freeze({
  PlaybackState: 'playback-state',
  PlaybackError: 'playback-error',
  PlaybackQueueEnded: 'playback-queue-ended',
  PlaybackTrackChanged: 'playback-track-changed',
  PlaybackMetadataReceived: 'playback-metadata-received',
  RemotePlay: 'remote-play',
  RemotePlayId: 'remote-play-id',
  RemotePlaySearch: 'remote-play-search',
  RemotePause: 'remote-pause',
  RemoteStop: 'remote-stop',
  RemoteSkip: 'remote-skip',
  RemoteNext: 'remote-next',
  RemotePrevious: 'remote-previous',
  RemoteJumpForward: 'remote-jump-forward',
  RemoteJumpBackward: 'remote-jump-backward',
  RemoteSeek: 'remote-seek',
  RemoteSetRating: 'remote-set-rating',
  RemoteDuck: 'remote-duck',
  RemoteLike: 'remote-like',
  RemoteDislike: 'remote-dislike',
  RemoteBookmark: 'remote-bookmark',
})

// Values follow android.support.v4.media.session.PlaybackStateCompat actions,
// which is what the fork's native module puts into its constants map.
export const Capability = Object.freeze({
  Play: 4,
  PlayFromId: 1024,
  PlayFromSearch: 2048,
  Pause: 2,
  Stop: 1,
  SeekTo: 256,
  Skip: 4096,
  SkipToNext: 32,
  SkipToPrevious: 16,
  JumpForward: 64,
  JumpBackward: 8,
  SetRating: 128,
  Like: 8192,
  Dislike: 16384,
  Bookmark: 32768,
})

// ExoPlayer repeat modes: REPEAT_MODE_OFF=0, REPEAT_MODE_ONE=1, REPEAT_MODE_ALL=2.
export const RepeatMode = Object.freeze({
  Off: 0,
  Track: 1,
  Queue: 2,
})

export const TrackType = Object.freeze({
  Default: 'default',
  Dash: 'dash',
  HLS: 'hls',
  SmoothStreaming: 'smoothstreaming',
})

export const PitchAlgorithm = Object.freeze({
  Linear: 0,
  Music: 1,
  Voice: 2,
})

export const RatingType = Object.freeze({
  Heart: 0,
  ThumbsUpDown: 1,
  ThreeStars: 2,
  FourStars: 3,
  FiveStars: 4,
  Percentage: 5,
})

export const IOSCategory = Object.freeze({
  Playback: 'playback',
  PlayAndRecord: 'playAndRecord',
  MultiRoute: 'multiRoute',
  Ambient: 'ambient',
  SoloAmbient: 'soloAmbient',
  Record: 'record',
})

export const IOSCategoryMode = Object.freeze({
  Default: 'default',
  GameChat: 'gameChat',
  Measurement: 'measurement',
  MoviePlayback: 'moviePlayback',
  SpokenAudio: 'spokenAudio',
  VideoChat: 'videoChat',
  VideoRecording: 'videoRecording',
  VoiceChat: 'voiceChat',
  VoicePrompt: 'voicePrompt',
})

export const IOSCategoryOptions = Object.freeze({
  MixWithOthers: 'mixWithOthers',
  DuckOthers: 'duckOthers',
  InterruptSpokenAudioAndMixWithOthers: 'interruptSpokenAudioAndMixWithOthers',
  AllowBluetooth: 'allowBluetooth',
  AllowBluetoothA2DP: 'allowBluetoothA2DP',
  AllowAirPlay: 'allowAirPlay',
  DefaultToSpeaker: 'defaultToSpeaker',
})
