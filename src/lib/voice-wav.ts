const RATE = 16_000

/** One channel of 16-bit sound with its header: the one format every speech service reads. */
export function wavFrom(sound: Float32Array, rate = RATE): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + sound.length * 2)
  const view = new DataView(bytes.buffer)
  const word = (at: number, text: string) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  word(0, 'RIFF')
  view.setUint32(4, 36 + sound.length * 2, true)
  word(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  word(36, 'data')
  view.setUint32(40, sound.length * 2, true)
  sound.forEach((v, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true))
  return bytes
}

/** Any recording a browser made, as small mono WAV. */
export async function recordingToWav(recording: Blob): Promise<File> {
  // Decoding with a context at this rate also brings the sound down to it.
  const context = new OfflineAudioContext(1, 1, RATE)
  const sound = await context.decodeAudioData(await recording.arrayBuffer())
  const mono = new Float32Array(sound.getChannelData(0))
  for (let c = 1; c < sound.numberOfChannels; c += 1) sound.getChannelData(c).forEach((v, i) => (mono[i]! += v))
  if (sound.numberOfChannels > 1) mono.forEach((v, i) => (mono[i] = v / sound.numberOfChannels))
  return new File([wavFrom(mono, sound.sampleRate)], 'voice.wav', { type: 'audio/wav' })
}
